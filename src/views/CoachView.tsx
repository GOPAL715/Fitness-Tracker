import { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles, Loader2, AlertTriangle, RefreshCw, Lightbulb, ListChecks, ArrowRight, Info, Plus, Trash2 } from "lucide-react";
import { EmptyState } from "../components/ui";
import {
  coachErrorMessage, confirmProposal, createConversation, createMemory, deleteConversation, deleteMemory,
  dismissProposal, getConversation, listConversations, listMemories, newIdempotencyKey, sendConversationMessage,
  streamConversationMessage, CoachStreamTransportError,
  applyAdaptation, dismissAdaptation, evaluateAdaptations, getAdaptations,
  ALLOWED_WINDOW_DAYS, DEFAULT_WINDOW_DAYS, MAX_QUESTION_LENGTH,
  COACH_MEMORY_KINDS,
  type CoachAdaptationChange, type CoachAdaptationOverview, type CoachAdaptationTarget, type CoachConversation,
  type CoachInsight, type CoachMemory, type CoachMemoryKind, type CoachStoredMessage, type WindowDays,
} from "../lib/api/coachApi";
import { buildLocalFallback, type LocalFallbackInput } from "../lib/coachFallback";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type Props = {
  /** Local aggregates used to build the fallback when the provider is unavailable. */
  fallbackInput: LocalFallbackInput;
};

/**
 * Extracts the in-progress `summary` string from a partially streamed Coach JSON
 * payload for the live preview bubble. Returns null until the summary field has
 * started arriving; escape sequences are decoded best-effort.
 */
function summaryFragment(text: string): string | null {
  const m = text.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)/);
  if (!m) return null;
  try {
    return JSON.parse(`"${m[1]}"`) as string;
  } catch {
    return m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"');
  }
}

/**
 * The AI Coach surface: persisted conversations (V28) over the single-turn machinery.
 *
 * <p>Each send is a real provider turn with server-assembled context (training facts, the
 * user's own memory notes, and recent turns — all fenced as data). Only validated answers are
 * persisted as assistant turns. When the provider is unavailable the view shows the
 * clearly-labelled local summary instead; that fallback is transient and never written into
 * the thread as if the AI had said it. A failed send keeps its idempotency key, so retrying
 * the same content resumes the exchange instead of double-billing.
 */
export default function CoachView({ fallbackInput }: Props) {
  const { t, locale } = useLocale();
  const [question, setQuestion] = useState("");
  const [windowDays, setWindowDays] = useState<WindowDays>(DEFAULT_WINDOW_DAYS);
  const [conversations, setConversations] = useState<CoachConversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CoachStoredMessage[]>([]);
  const [memories, setMemories] = useState<CoachMemory[]>([]);
  const [memoryKind, setMemoryKind] = useState<CoachMemoryKind>("fact");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [streamWorking, setStreamWorking] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [showFallback, setShowFallback] = useState(false);
  const [proposalBusyId, setProposalBusyId] = useState<string | null>(null);
  const [adaptations, setAdaptations] = useState<CoachAdaptationOverview | null>(null);
  const [adaptationBusy, setAdaptationBusy] = useState<"review" | "apply" | "dismiss" | null>(null);
  const [adaptationError, setAdaptationError] = useState<string | null>(null);
  const [adaptationNotice, setAdaptationNotice] = useState<string | null>(null);
  const [adaptationGaps, setAdaptationGaps] = useState<string[] | null>(null);
  const pendingKeyRef = useRef<{ content: string; key: string } | null>(null);

  const refreshConversations = useCallback(async () => {
    try {
      setConversations(await listConversations());
      setListError(null);
    } catch {
      setListError(t("coach.loadConversationsError"));
    }
  }, [t]);

  const refreshMemories = useCallback(async () => {
    try {
      setMemories(await listMemories());
      setMemoryError(null);
    } catch {
      setMemoryError(t("coach.loadMemoriesError"));
    }
  }, [t]);

  useEffect(() => { void refreshConversations(); }, [refreshConversations]);
  useEffect(() => { void refreshMemories(); }, [refreshMemories]);

  const loadAdaptations = useCallback(async (surfaceError: boolean) => {
    try {
      setAdaptations(await getAdaptations());
      if (surfaceError) setAdaptationError(null);
    } catch {
      // The panel is secondary to the conversation. A failed first load stays quiet and retryable;
      // a failure after an explicit action is written into the panel's own error line (role=status,
      // never role=alert) so the main chat error region keeps one unambiguous message.
      if (surfaceError) setAdaptationError(t("coach.adaptiveLoadError"));
    }
  }, [t]);

  useEffect(() => { void loadAdaptations(false); }, [loadAdaptations]);

  function pendingKeyFor(content: string): string {
    if (pendingKeyRef.current && pendingKeyRef.current.content === content) return pendingKeyRef.current.key;
    const key = newIdempotencyKey();
    pendingKeyRef.current = { content, key };
    return key;
  }

  async function openConversation(id: string) {
    setError(null);
    setShowFallback(false);
    try {
      const detail = await getConversation(id);
      setActiveId(detail.id);
      setMessages(detail.messages);
    } catch (e) {
      setError(coachErrorMessage(e, t));
    }
  }

  function startNewChat() {
    setActiveId(null);
    setMessages([]);
    setQuestion("");
    setError(null);
    setShowFallback(false);
    pendingKeyRef.current = null;
  }

  async function removeConversation(id: string) {
    setError(null);
    try {
      await deleteConversation(id);
      if (id === activeId) startNewChat();
      await refreshConversations();
    } catch (e) {
      setError(coachErrorMessage(e, t) || t("coach.conversationDeleteError"));
    }
  }

  async function send() {
    if (question.length > 0 && question.trim().length === 0) {
      setError(t("coach.questionRequired"));
      return;
    }
    if (question.length > MAX_QUESTION_LENGTH) {
      setError(t("coachApi.questionTooLong", { max: MAX_QUESTION_LENGTH }));
      return;
    }
    const content = question.trim() || t("coach.generalReviewPrompt");
    setLoading(true);
    setError(null);
    setShowFallback(false);
    try {
      let conversationId = activeId;
      if (!conversationId) {
        const created = await createConversation();
        conversationId = created.id;
        setActiveId(conversationId);
        setConversations((prev) => [created, ...prev]);
      }
      const streamKey = pendingKeyFor(content);
      let result;
      try {
        result = await streamConversationMessage(conversationId, content, windowDays, streamKey, (s) => {
          setStreamWorking(s === "working");
        }, (accumulated) => setStreamingText(accumulated));
      } catch (err) {
        // Transport failure only: the server persists the user turn before calling the
        // provider, so retrying the classic endpoint with the same key replays safely.
        // Server error events (quota, provider down) surface through the outer handler.
        if (!(err instanceof CoachStreamTransportError)) throw err;
        result = await sendConversationMessage(conversationId, content, windowDays, streamKey);
      } finally {
        setStreamWorking(false);
        setStreamingText("");
      }
      if (result.replay) {
        const detail = await getConversation(conversationId);
        setMessages(detail.messages);
      } else {
        setMessages((prev) => [
          ...prev,
          ...(result.user_message ? [result.user_message] : []),
          result.assistant_message,
        ]);
      }
      setQuestion("");
      pendingKeyRef.current = null;
      void refreshConversations();
    } catch (err) {
      setError(coachErrorMessage(err, t));
      // Only the provider being unavailable is papered over. A quota refusal, a rejected request
      // or a replay each mean something specific, and silently substituting other content would
      // hide the reason the user is looking at.
      const status = (err as { status?: number })?.status;
      if (status === 502 || status === 503 || status === 0) setShowFallback(true);
    } finally {
      setLoading(false);
    }
  }

  async function applyProposal(message: CoachStoredMessage) {
    if (!activeId) return;
    setProposalBusyId(message.id);
    setError(null);
    try {
      const result = await confirmProposal(activeId, message.id);
      setMessages((prev) => prev.map((m) =>
        m.id === message.id
          ? { ...m, proposal_status: "applied", proposal_result: result.template_id ?? m.proposal_result }
          : m));
    } catch (e) {
      setError(coachErrorMessage(e, t));
    } finally {
      setProposalBusyId(null);
    }
  }

  async function dismissProposalFor(message: CoachStoredMessage) {
    if (!activeId) return;
    setProposalBusyId(message.id);
    setError(null);
    try {
      await dismissProposal(activeId, message.id);
      setMessages((prev) => prev.map((m) =>
        m.id === message.id ? { ...m, proposal_status: "dismissed" } : m));
    } catch (e) {
      setError(coachErrorMessage(e, t));
    } finally {
      setProposalBusyId(null);
    }
  }

  async function addMemory() {
    const content = memoryDraft.trim();
    if (!content) return;
    setMemoryError(null);
    try {
      const created = await createMemory(memoryKind, content);
      setMemories((prev) => [...prev, created]);
      setMemoryDraft("");
    } catch (e) {
      setMemoryError(coachErrorMessage(e, t) || t("coach.memorySaveError"));
    }
  }

  async function removeMemory(id: string) {
    setMemoryError(null);
    try {
      await deleteMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (e) {
      setMemoryError(coachErrorMessage(e, t) || t("coach.memoryDeleteError"));
    }
  }

  // ------------------------------------------------------------ adaptive targets (V36)

  async function reviewAdaptations() {
    setAdaptationBusy("review");
    setAdaptationError(null);
    setAdaptationNotice(null);
    try {
      const result = await evaluateAdaptations();
      setAdaptations((prev) => ({
        window_days: result.window_days,
        targets: result.targets,
        pending: result.pending,
        recent: prev?.recent ?? [],
      }));
      setAdaptationGaps(result.gaps);
      if (result.status === "none") setAdaptationNotice(t("coach.adaptiveNone"));
    } catch (e) {
      setAdaptationError(coachErrorMessage(e, t));
    } finally {
      setAdaptationBusy(null);
    }
  }

  function adaptationConflict(error: unknown): boolean {
    return (error as { status?: number })?.status === 409;
  }

  async function applyPendingAdaptation() {
    const proposal = adaptations?.pending;
    if (!proposal) return;
    setAdaptationBusy("apply");
    setAdaptationError(null);
    setAdaptationNotice(null);
    try {
      await applyAdaptation(proposal.id);
      setAdaptationNotice(t("coach.adaptiveApplied"));
      await loadAdaptations(true);
    } catch (e) {
      if (adaptationConflict(e)) {
        setAdaptationNotice(t("coach.adaptiveStale"));
        await loadAdaptations(true);
      } else {
        setAdaptationError(coachErrorMessage(e, t));
      }
    } finally {
      setAdaptationBusy(null);
    }
  }

  async function dismissPendingAdaptation() {
    const proposal = adaptations?.pending;
    if (!proposal) return;
    setAdaptationBusy("dismiss");
    setAdaptationError(null);
    setAdaptationNotice(null);
    try {
      await dismissAdaptation(proposal.id);
      setAdaptationNotice(t("coach.adaptiveDismissed"));
      await loadAdaptations(true);
    } catch (e) {
      if (adaptationConflict(e)) {
        setAdaptationNotice(t("coach.adaptiveStale"));
        await loadAdaptations(true);
      } else {
        setAdaptationError(coachErrorMessage(e, t));
      }
    } finally {
      setAdaptationBusy(null);
    }
  }

  const kindLabel = (kind: CoachMemoryKind) =>
    t(({ injury: "coach.kindInjury", equipment: "coach.kindEquipment", schedule: "coach.kindSchedule", goal: "coach.kindGoal", preference: "coach.kindPreference", fact: "coach.kindFact" })[kind] as TranslationKey);

  // Adaptive-target helpers. The server sends a stable rule/gap code plus the numbers, never a
  // sentence to render, so every explanation below comes from the locale dictionary.
  const targetLabels: Record<CoachAdaptationTarget, TranslationKey> = {
    calorie_target: "profile.ruleCalories",
    protein_target_g: "profile.ruleProtein",
    activity_target: "profile.ruleWorkouts",
    weekly_minutes: "profile.ruleMinutes",
    step_target: "profile.ruleSteps",
  };
  const ruleKeys: Record<string, TranslationKey> = {
    calorie_reduce: "coach.adaptiveRule.calorie_reduce",
    calorie_increase: "coach.adaptiveRule.calorie_increase",
    protein_bodyweight: "coach.adaptiveRule.protein_bodyweight",
    activity_reduce: "coach.adaptiveRule.activity_reduce",
    activity_increase: "coach.adaptiveRule.activity_increase",
    weekly_minutes_align: "coach.adaptiveRule.weekly_minutes_align",
    steps_increase: "coach.adaptiveRule.steps_increase",
  };
  const gapKeys: Record<string, TranslationKey> = {
    weight_needs_three_readings: "coach.adaptiveGap.weight_needs_three_readings",
    weight_needs_two_weeks: "coach.adaptiveGap.weight_needs_two_weeks",
    protein_needs_bodyweight: "coach.adaptiveGap.protein_needs_bodyweight",
    training_needs_two_sessions: "coach.adaptiveGap.training_needs_two_sessions",
    training_minutes_missing: "coach.adaptiveGap.training_minutes_missing",
    steps_need_ten_days: "coach.adaptiveGap.steps_need_ten_days",
    profile_incomplete: "coach.adaptiveGap.profile_incomplete",
  };
  const changeText = (change: CoachAdaptationChange) => {
    const key = ruleKeys[change.rule];
    return key
      ? t(key, change.vars)
      : t("coach.adaptiveRuleUnknown", { target: t(targetLabels[change.target]) });
  };
  const gapText = (code: string) => {
    const key = gapKeys[code];
    return key ? t(key) : t("coach.adaptiveGapUnknown");
  };
  const formatDay = (iso: string | null) => {
    if (!iso) return "";
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale, { month: "short", day: "numeric" });
  };
  const statusLabel = (status: string) =>
    status === "applied" ? t("coach.adaptiveStatusApplied")
      : status === "dismissed" ? t("coach.adaptiveStatusDismissed")
        : t("coach.adaptiveStatusPending");
  const pendingAdaptation = adaptations?.pending ?? null;
  const adaptationBasis = pendingAdaptation?.basis;

  const fallbackInsight = showFallback ? buildLocalFallback(fallbackInput, windowDays) : null;

  return (
    <div className="flex-col">
      <div>
        <h1 className="section-title">{t("coach.title")}</h1>
        <p className="section-sub">{t("coach.subtitle")}</p>
      </div>

      <div className="card form-group">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className="stat-label">{t("coach.adaptiveTitle")}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void reviewAdaptations()}
            disabled={adaptationBusy !== null}
          >
            {adaptationBusy === "review" ? <Loader2 size={14} className="spinner" /> : <RefreshCw size={14} />}
            {adaptationBusy === "review" ? t("coach.adaptiveReviewing") : t("coach.adaptiveReview")}
          </button>
        </div>
        <p className="stat-meta" style={{ margin: "4px 0 10px" }}>{t("coach.adaptiveIntro")}</p>

        {adaptations && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 10 }}>
            {(Object.keys(targetLabels) as CoachAdaptationTarget[]).map((target) => {
              const value = adaptations.targets[target];
              if (value === undefined) return null;
              return (
                <div key={target} style={{ minWidth: 110 }}>
                  <div className="stat-meta" style={{ margin: 0 }}>{t(targetLabels[target])}</div>
                  <div style={{ fontWeight: 600 }}>{value.toLocaleString(locale)}</div>
                </div>
              );
            })}
          </div>
        )}

        {adaptationError && <p className="form-error" role="status">{adaptationError}</p>}
        {adaptationNotice && (
          <p className="stat-meta" role="status" style={{ margin: "0 0 8px", color: "var(--success)" }}>
            {adaptationNotice}
          </p>
        )}

        {pendingAdaptation ? (
          <div className="flex-col" style={{ gap: 6 }}>
            <span className="stat-label">{t("coach.adaptivePending")}</span>
            {adaptationBasis && (
              <p className="stat-meta" style={{ margin: 0 }}>
                {t("coach.adaptiveBasis", {
                  window: adaptations?.window_days ?? pendingAdaptation.window_days,
                  readings: adaptationBasis.weight.readings,
                  sessions: adaptationBasis.training.sessions,
                  stepDays: adaptationBasis.steps.days,
                })}
              </p>
            )}
            <ul className="reco-text" style={{ margin: 0 }}>
              {pendingAdaptation.changes.map((change) => (
                <li key={change.target}>
                  <strong>{t(targetLabels[change.target])}</strong>:{" "}
                  {change.from.toLocaleString(locale)} → {change.to.toLocaleString(locale)} — {changeText(change)}
                </li>
              ))}
            </ul>
            {pendingAdaptation.gaps.length > 0 && (
              <div>
                <span className="stat-label">{t("coach.adaptiveGaps")}</span>
                <ul className="reco-text" style={{ margin: 0 }}>
                  {pendingAdaptation.gaps.map((gap) => <li key={gap}>{gapText(gap)}</li>)}
                </ul>
              </div>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={adaptationBusy !== null}
                onClick={() => void applyPendingAdaptation()}
              >
                {adaptationBusy === "apply" ? t("coach.adaptiveApplying") : t("coach.adaptiveApply")}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={adaptationBusy !== null}
                onClick={() => void dismissPendingAdaptation()}
              >
                {t("coach.adaptiveDismiss")}
              </button>
            </div>
          </div>
        ) : adaptationGaps && adaptationGaps.length > 0 ? (
          <div>
            <span className="stat-label">{t("coach.adaptiveGaps")}</span>
            <ul className="reco-text" style={{ margin: 0 }}>
              {adaptationGaps.map((gap) => <li key={gap}>{gapText(gap)}</li>)}
            </ul>
          </div>
        ) : null}

        {adaptations && adaptations.recent.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <span className="stat-label">{t("coach.adaptiveHistory")}</span>
            <ul className="reco-text" style={{ margin: 0 }}>
              {adaptations.recent.map((item) => {
                const day = formatDay(item.decided_at ?? item.created_at);
                const summary = item.changes
                  .map((change) => `${t(targetLabels[change.target])} ${change.from.toLocaleString(locale)} → ${change.to.toLocaleString(locale)}`)
                  .join(", ");
                return (
                  <li key={item.id}>
                    {statusLabel(item.status)}
                    {day ? ` · ${day}` : ""}
                    {summary ? ` · ${summary}` : ""}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div className="card form-group">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span className="stat-label">{t("coach.conversations")}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={startNewChat} disabled={loading}>
            <Plus size={14} /> {t("coach.newChat")}
          </button>
        </div>
        {listError && <div className="form-error" role="alert"><span>{listError}</span></div>}
        {conversations.length === 0 ? (
          <p className="stat-meta" style={{ margin: 0 }}>{t("coach.noConversations")}</p>
        ) : (
          <div className="flex-col" style={{ gap: 6 }}>
            {conversations.map((c) => (
              <div key={c.id} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button
                  type="button"
                  className={`chip ${c.id === activeId ? "chip-on" : ""}`}
                  style={{ flex: 1, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                  onClick={() => void openConversation(c.id)}
                >
                  {c.title || t("coach.newConversation")}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`${t("coach.deleteConversation")}: ${c.title || t("coach.newConversation")}`}
                  onClick={() => void removeConversation(c.id)}
                >
                  <Trash2 size={14} color="var(--danger)" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {messages.length === 0 && !loading && !showFallback && (
        <EmptyState
          icon={<Sparkles size={28} />}
          title={t("coach.emptyTitle")}
          message={t("coach.emptyMsg")}
        />
      )}

      {messages.map((m) =>
        m.role === "user" ? (
          <div key={m.id} className="card form-group" style={{ margin: 0 }}>
            <span className="stat-label">{t("coach.you")}</span>
            <p className="reco-text" style={{ margin: "4px 0 0" }}>{m.content}</p>
          </div>
        ) : m.insight ? (
          <InsightCard
            key={m.id}
            insight={m.insight}
            proposalStatus={m.proposal_status}
            proposalBusy={proposalBusyId === m.id}
            onConfirmProposal={() => void applyProposal(m)}
            onDismissProposal={() => void dismissProposalFor(m)}
          />
        ) : (
          <div key={m.id} className="card form-group" style={{ margin: 0 }}>
            <p className="reco-text" style={{ margin: 0 }}>{m.content}</p>
          </div>
        ),
      )}

      {streamingText && summaryFragment(streamingText) && (
        <div className="card form-group" style={{ margin: 0 }} aria-live="polite">
          <p className="reco-text" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{summaryFragment(streamingText)}…</p>
        </div>
      )}

      {showFallback && fallbackInsight && (
        <>
          <div className="warn-note" role="status">
            <AlertTriangle size={16} />
            <span>
              {t("coach.unavailableNote")}
            </span>
          </div>
          <InsightCard insight={fallbackInsight} />
        </>
      )}

      <div className="card form-group">
        <label className="form-label" htmlFor="coach-question">{t("coach.questionLabel")}</label>
        <textarea
          id="coach-question"
          className="form-input"
          rows={3}
          maxLength={MAX_QUESTION_LENGTH}
          placeholder={t("coach.questionPlaceholder")}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <div className="header-actions" style={{ justifyContent: "space-between" }}>
          <span className="stat-meta">{question.length} / {MAX_QUESTION_LENGTH}</span>
          <div className="habit-days" role="group" aria-label={t("coach.timeWindow")}>
            {ALLOWED_WINDOW_DAYS.map((days) => (
              <button
                key={days}
                type="button"
                className={`chip ${windowDays === days ? "chip-on" : ""}`}
                aria-pressed={windowDays === days}
                onClick={() => setWindowDays(days)}
              >
                {days}d
              </button>
            ))}
          </div>
        </div>

        <div className="header-actions" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={startNewChat} disabled={loading}>
            <RefreshCw size={16} /> {t("coach.clear")}
          </button>
          <button type="button" className="btn" onClick={() => void send()} disabled={loading}>
            {loading ? <Loader2 size={16} className="spinner" /> : <Sparkles size={16} />}
            {loading ? t("coach.sending") : question.trim() ? t("coach.send") : t("coach.getInsights")}
          </button>
        </div>
        {loading && streamWorking && (
          <p className="stat-meta" role="status" style={{ margin: "0 0 8px", textAlign: "right" }}>
            {t("coach.streamWorking")}
          </p>
        )}

        {error && (
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}
      </div>

      <div className="card form-group">
        <span className="stat-label">{t("coach.memoryTitle")}</span>
        <p className="stat-meta" style={{ margin: "4px 0 10px" }}>{t("coach.memoryIntro")}</p>
        {memoryError && (
          <div className="form-error" role="alert" style={{ marginBottom: 10 }}>
            <AlertTriangle size={16} />
            <span>{memoryError}</span>
          </div>
        )}
        {memories.length === 0 ? (
          <p className="stat-meta" style={{ margin: "0 0 10px" }}>{t("coach.noMemories")}</p>
        ) : (
          <div className="flex-col" style={{ gap: 6, marginBottom: 10 }}>
            {memories.map((m) => (
              <div key={m.id} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span className="badge badge-pending">{kindLabel(m.kind)}</span>
                <span style={{ flex: 1, fontSize: 13, color: "var(--text-secondary)" }}>{m.content}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`${t("coach.deleteMemory")}: ${m.content}`}
                  onClick={() => void removeMemory(m.id)}
                >
                  <Trash2 size={14} color="var(--danger)" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select
            className="form-select"
            style={{ width: "auto" }}
            aria-label={t("coach.memoryKind")}
            value={memoryKind}
            onChange={(e) => setMemoryKind(e.target.value as CoachMemoryKind)}
          >
            {COACH_MEMORY_KINDS.map((kind) => (
              <option key={kind} value={kind}>{kindLabel(kind)}</option>
            ))}
          </select>
          <input
            className="form-input"
            style={{ flex: 1, minWidth: 180 }}
            placeholder={t("coach.memoryPlaceholder")}
            aria-label={t("coach.memoryTitle")}
            maxLength={300}
            value={memoryDraft}
            onChange={(e) => setMemoryDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void addMemory(); }}
          />
          <button type="button" className="btn btn-secondary btn-sm" disabled={!memoryDraft.trim()} onClick={() => void addMemory()}>
            {t("coach.addMemory")}
          </button>
        </div>
      </div>

      <div className="info-note">
        <Info size={16} />
        <p className="reco-text">
          {t("coach.disclaimer")}
        </p>
      </div>
    </div>
  );
}

function InsightCard({ insight, proposalStatus, proposalBusy, onConfirmProposal, onDismissProposal }: {
  insight: CoachInsight;
  proposalStatus?: CoachStoredMessage["proposal_status"];
  proposalBusy?: boolean;
  onConfirmProposal?: () => void;
  onDismissProposal?: () => void;
}) {
  const { t } = useLocale();
  const plan = insight.proposed_plan;
  const planUnmatched = plan ? plan.exercises.some((ex) => !ex.exercise_id) : false;
  const windowText = insight.windowKey ? t(insight.windowKey, insight.windowVars) : "";
  const renderText = (text: string, key?: TranslationKey, vars?: Record<string, string | number>) =>
    key ? t(key, { ...vars, window: windowText }) : text;
  return (
    <article className="card form-group" aria-live="polite" style={{ margin: 0 }}>
      <p className="reco-text"><strong>{renderText(insight.summary, insight.summaryKey, insight.summaryVars)}</strong></p>
      {plan && proposalStatus !== "dismissed" && (
        <section className="flex-col" style={{ gap: 6 }}>
          <h3 className="stat-label">{t("coach.proposedPlan")}: {plan.title}</h3>
          <ul className="reco-text" style={{ margin: 0 }}>
            {plan.exercises.map((ex, i) => (
              <li key={i}>
                {t("coach.planExercise", { name: ex.name, sets: ex.sets, reps: ex.reps })}
                {ex.weight !== null ? ` @ ${ex.weight}` : ""}
                {!ex.exercise_id && <span style={{ color: "var(--warning)" }}> — {t("coach.planUnmatched")}</span>}
              </li>
            ))}
          </ul>
          {proposalStatus === "pending" && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={planUnmatched || proposalBusy}
                onClick={onConfirmProposal}
              >
                {proposalBusy ? t("coach.applyingPlan") : t("coach.confirmPlan")}
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={proposalBusy}
                onClick={onDismissProposal}
              >
                {t("coach.dismissPlan")}
              </button>
            </div>
          )}
          {proposalStatus === "applied" && (
            <span className="badge badge-done">{t("coach.planAdded")}</span>
          )}
        </section>
      )}
      <CoachSection icon={<ListChecks size={16} />} title={t("coach.observations")} items={insight.observations}
        keys={insight.observationKeys} vars={insight.observationVars} renderText={renderText} />
      <CoachSection icon={<Lightbulb size={16} />} title={t("coach.suggestions")} items={insight.recommendations}
        keys={insight.recommendationKeys} vars={insight.recommendationVars} renderText={renderText} />
      <CoachSection icon={<ArrowRight size={16} />} title={t("coach.nextSteps")} items={insight.next_actions}
        keys={insight.nextActionKeys} vars={insight.nextActionVars} renderText={renderText} />
      {insight.warnings.length > 0 && (
        <section className="warn-note" aria-label={t("coach.safetyNotes")}>
          <span className="reco-icon"><AlertTriangle size={16} /></span>
          <div>
            <strong>{t("coach.worthChecking")}</strong>
            <ul className="reco-text">{insight.warnings.map((w, i) => <li key={i}>{renderText(w, insight.warningKeys?.[i], insight.warningVars?.[i])}</li>)}</ul>
          </div>
        </section>
      )}
      {insight.model && <p className="stat-meta">{t("coach.generatedBy", { model: insight.model })}</p>}
    </article>
  );
}

function CoachSection({ icon, title, items, keys, vars, renderText }: {
  icon: React.ReactNode; title: string; items: string[];
  keys?: Array<TranslationKey | undefined>;
  vars?: Array<Record<string, string | number> | undefined>;
  renderText?: (text: string, key?: TranslationKey, vars?: Record<string, string | number>) => string;
}) {
  if (!items || items.length === 0) return null;
  const render = renderText ?? ((text: string) => text);
  return (
    <section className="flex-col" style={{ gap: 6 }}>
      <h3 className="stat-label"><span className="reco-icon">{icon}</span> {title}</h3>
      <ul className="reco-text">{items.map((item, i) => <li key={i}>{render(item, keys?.[i], vars?.[i])}</li>)}</ul>
    </section>
  );
}
