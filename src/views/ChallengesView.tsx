import { useCallback, useEffect, useState } from "react";
import { Trophy, Plus, Check, X, LogOut, Trash2 } from "lucide-react";
import { EmptyState, Modal, SectionHeader } from "../components/ui";
import {
  acceptChallengeInvite, createChallenge, declineChallengeInvite, deleteChallengeComment,
  discoverChallenges, getChallenge, getFriendsOverview, inviteToChallenge, joinChallenge,
  leaveChallenge, listChallengeComments, listIncomingInvites, listMyChallenges,
  postChallengeComment,
  type Challenge, type ChallengeComment, type ChallengeDetail, type ChallengeInvite,
  type ChallengeMetric, type ChallengeVisibility, type FriendRef,
} from "../lib/api/socialApi";
import { ApiError } from "../lib/api/apiClient";
import { formatDate, relativeTime } from "../lib/utils";
import { useLocale } from "../lib/i18n";

function progressPct(c: Challenge): number {
  if (!c.target) return 0;
  return Math.min(100, Math.round((Number(c.mine) / Number(c.target)) * 100));
}

function entryPct(entryProgress: number, target: number): number {
  if (!target) return 0;
  return Math.min(100, Math.round((Number(entryProgress) / Number(target)) * 100));
}

function defaultEndsOn(): string {
  const d = new Date();
  d.setDate(d.getDate() + 7);
  return d.toISOString().slice(0, 10);
}

function failureMessage(e: unknown, fallback: string): string {
  return e instanceof ApiError && e.message ? e.message : fallback;
}

export default function ChallengesView() {
  const { t } = useLocale();
  const metricLabel = (m: ChallengeMetric) =>
    t(m === "WORKOUTS" ? "metric.workouts" : m === "MINUTES" ? "metric.minutes" : "metric.steps");
  const [mine, setMine] = useState<Challenge[]>([]);
  const [discover, setDiscover] = useState<Challenge[]>([]);
  const [invites, setInvites] = useState<ChallengeInvite[]>([]);
  const [friends, setFriends] = useState<FriendRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ChallengeDetail | null>(null);
  const [inviteFor, setInviteFor] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: "", description: "", metric: "WORKOUTS" as ChallengeMetric, target: "", ends_on: defaultEndsOn(),
    visibility: "private" as ChallengeVisibility,
  });
  const [comments, setComments] = useState<ChallengeComment[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentError, setCommentError] = useState<string | null>(null);
  const [postingComment, setPostingComment] = useState(false);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [myChallenges, discoverable, incoming, overview] = await Promise.all([
        listMyChallenges(),
        discoverChallenges(),
        listIncomingInvites(),
        getFriendsOverview().catch(() => null),
      ]);
      setMine(myChallenges);
      setDiscover(discoverable);
      setInvites(incoming);
      setFriends(overview?.friends ?? []);
    } catch {
      setError(t("challenges.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  async function act(key: string, action: () => Promise<unknown>, failure: string) {
    setBusyId(key);
    setError(null);
    try {
      await action();
      await load();
      if (detail) {
        try { setDetail(await getChallenge(detail.id)); } catch { setDetail(null); }
      }
    } catch (e) {
      setError(failureMessage(e, failure));
    } finally {
      setBusyId(null);
    }
  }

  async function loadComments(challengeId: string) {
    try {
      setComments(await listChallengeComments(challengeId));
    } catch {
      setComments([]);
      setCommentError(t("common.commentsLoadError"));
    }
  }

  async function openDetail(id: string) {
    setError(null);
    setCommentError(null);
    setCommentDraft("");
    setComments([]);
    try {
      setDetail(await getChallenge(id));
      setInviteFor("");
      await loadComments(id);
    } catch {
      setError(t("challenges.detailLoadError"));
    }
  }

  async function submitComment() {
    if (!detail) return;
    const body = commentDraft.trim();
    if (!body) return;
    setPostingComment(true);
    setCommentError(null);
    try {
      const created = await postChallengeComment(detail.id, body);
      setComments((prev) => [...prev, created]);
      setCommentDraft("");
    } catch (e) {
      setCommentError(failureMessage(e, t("common.commentPostError")));
    } finally {
      setPostingComment(false);
    }
  }

  async function removeComment(comment: ChallengeComment) {
    if (!detail) return;
    setDeletingCommentId(comment.id);
    setCommentError(null);
    try {
      await deleteChallengeComment(detail.id, comment.id);
      setComments((prev) => prev.filter((c) => c.id !== comment.id));
    } catch (e) {
      setCommentError(failureMessage(e, t("common.commentDeleteError")));
    } finally {
      setDeletingCommentId(null);
    }
  }

  async function submitCreate() {
    const title = form.title.trim();
    const target = Number(form.target);
    if (!title) { setCreateError(t("challenges.titleRequired")); return; }
    if (!Number.isFinite(target) || target <= 0) { setCreateError(t("challenges.targetInvalid")); return; }
    setCreating(true);
    setCreateError(null);
    try {
      await createChallenge({
        title,
        description: form.description.trim() || null,
        metric: form.metric,
        target,
        visibility: form.visibility,
        ends_on: form.ends_on || null,
      });
      setForm({ title: "", description: "", metric: "WORKOUTS", target: "", ends_on: defaultEndsOn(), visibility: "private" });
      await load();
    } catch (e) {
      setCreateError(failureMessage(e, t("challenges.createError")));
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div className="loading-wrap" style={{ minHeight: 240 }} role="status" aria-live="polite">
        <div className="spinner" />
        <p className="loading-text">{t("challenges.loading")}</p>
      </div>
    );
  }

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <SectionHeader title={t("challenges.title")} subtitle={t("challenges.subtitle")} />
      {error && <div className="form-error" role="alert"><span>{error}</span></div>}

      {invites.length > 0 && (
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: "0 0 10px" }}>
            {t("challenges.invitations")} <span style={{ color: "var(--text-faint)", fontWeight: 600 }}>· {invites.length}</span>
          </h3>
          <div className="flex-col" style={{ gap: 8 }}>
            {invites.map((inv) => (
              <div key={inv.invite_id} className="workout-item" style={{ padding: "10px 14px" }}>
                <div className="workout-info">
                  <div className="workout-title" style={{ fontSize: 14 }}>{inv.title}</div>
                  <div className="workout-meta">
                    <span>{inv.target} {metricLabel(inv.metric)}</span>
                    <span>{t("challenges.endsOn", { date: formatDate(inv.ends_on) })}</span>
                    {inv.invited_by_name && <span>{t("challenges.from", { name: inv.invited_by_name })}</span>}
                  </div>
                </div>
                <span style={{ display: "inline-flex", gap: 6 }}>
                  <button type="button" className="btn btn-sm" disabled={busyId === inv.invite_id}
                    onClick={() => void act(inv.invite_id, () => acceptChallengeInvite(inv.invite_id), t("challenges.acceptInviteError"))}>
                    <Check size={14} /> {t("common.accept")}
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busyId === inv.invite_id}
                    onClick={() => void act(inv.invite_id, () => declineChallengeInvite(inv.invite_id), t("challenges.declineInviteError"))}>
                    <X size={14} /> {t("common.decline")}
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <div className="stat-label" style={{ marginBottom: 10 }}>{t("challenges.start")}</div>
        {createError && <div className="form-error" role="alert" style={{ marginBottom: 12 }}><span>{createError}</span></div>}
        <div className="flex-col" style={{ gap: 12 }}>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">{t("challenges.titleLabel")}</label>
              <input className="form-input" placeholder={t("challenges.titlePlaceholder")} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{t("challenges.measure")}</label>
              <select className="form-select" value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value as ChallengeMetric })}>
                <option value="WORKOUTS">{metricLabel("WORKOUTS")}</option>
                <option value="MINUTES">{metricLabel("MINUTES")}</option>
                <option value="STEPS">{metricLabel("STEPS")}</option>
              </select>
            </div>
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label">{t("challenges.targetLabel", { metric: metricLabel(form.metric) })}</label>
              <input className="form-input" type="number" min={1} inputMode="numeric" aria-label="Target" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label">{t("challenges.endsOnLabel")}</label>
              <input className="form-input" type="date" aria-label="Ends on" value={form.ends_on} onChange={(e) => setForm({ ...form, ends_on: e.target.value })} />
            </div>
          </div>
          <div className="form-group">
            <label className="form-label">{t("challenges.visibilityLabel")}</label>
            <select className="form-select" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value as ChallengeVisibility })} aria-label={t("challenges.visibilityLabel")}>
              <option value="private">{t("challenges.visibilityPrivate")}</option>
              <option value="public">{t("challenges.visibilityPublic")}</option>
            </select>
            <span className="stat-meta">{t("challenges.visibilityHint")}</span>
          </div>
          <div className="form-group">
            <label className="form-label">{t("challenges.descriptionLabel")}</label>
            <input className="form-input" placeholder={t("challenges.descriptionPlaceholder")} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="button" className="btn" onClick={() => void submitCreate()} disabled={creating}>
              <Plus size={14} /> {creating ? t("challenges.creating") : t("challenges.create")}
            </button>
          </div>
        </div>
      </div>

      <div>
        <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: "0 0 10px" }}>
          {t("challenges.yourChallenges")} {mine.length > 0 && <span style={{ color: "var(--text-faint)", fontWeight: 600 }}>· {mine.length}</span>}
        </h3>
        {mine.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Trophy size={28} color="var(--text-faint)" />}
              title={t("challenges.noChallengesTitle")}
              message={t("challenges.noChallengesMsg")}
            />
          </div>
        ) : (
          <div className="grid-2">
            {mine.map((c) => (
              <button key={c.id} type="button" className="card" style={{ textAlign: "left", cursor: "pointer" }} onClick={() => void openDetail(c.id)}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{c.title}</span>
                  {c.completed && <span className="badge badge-done">{t("common.completed")}</span>}
                </div>
                <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "8px 0 10px", lineHeight: 1.5 }}>
                  {c.target} {metricLabel(c.metric)} · {t("challenges.endsOnLower", { date: formatDate(c.ends_on) })} · {t("challenges.participantsIn", { count: c.participant_count })}
                  {c.visibility === "public" && <> · {t("challenges.visibilityPublic")}</>}
                </p>
                <div className="stat-bar" style={{ marginBottom: 6 }}>
                  <div className="stat-bar-fill" style={{ width: `${progressPct(c)}%`, background: "var(--accent)" }} />
                </div>
                <span className="stat-meta">{c.mine} / {c.target} {metricLabel(c.metric)} · {progressPct(c)}%</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {discover.length > 0 && (
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: "0 0 10px" }}>{t("challenges.discover")}</h3>
          <div className="flex-col" style={{ gap: 8 }}>
            {discover.map((c) => (
              <div key={c.id} className="workout-item" style={{ padding: "10px 14px" }}>
                <div className="workout-info">
                  <div className="workout-title" style={{ fontSize: 14 }}>{c.title}</div>
                  <div className="workout-meta">
                    <span>{c.target} {metricLabel(c.metric)}</span>
                    <span>{t("challenges.endsOn", { date: formatDate(c.ends_on) })}</span>
                    <span>{t("challenges.participantsIn", { count: c.participant_count })}</span>
                  </div>
                </div>
                <button type="button" className="btn btn-sm" disabled={busyId === c.id}
                  onClick={() => void act(c.id, () => joinChallenge(c.id), t("challenges.joinError"))}>
                  {t("challenges.join")}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {detail && (
        <Modal title={detail.title} onClose={() => setDetail(null)}>
          <div className="flex-col" style={{ gap: 16 }}>
            <div className="workout-meta">
              <span>{detail.target} {metricLabel(detail.metric)}</span>
              <span>{formatDate(detail.starts_on)} – {formatDate(detail.ends_on)}</span>
              <span>{t("challenges.participants", { count: detail.participant_count })}</span>
              {detail.completed && <span className="badge badge-done">{t("common.completed")}</span>}
            </div>
            {detail.description && (
              <p style={{ fontSize: 14, color: "var(--text-secondary)", margin: 0, lineHeight: 1.6 }}>{detail.description}</p>
            )}

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>{t("challenges.leaderboard")}</div>
              <div className="flex-col" style={{ gap: 8 }}>
                {detail.leaderboard.map((entry, i) => (
                  <div key={entry.user_id} className="workout-item" style={{ padding: "10px 14px", ...(entry.me ? { borderColor: "var(--accent)" } : {}) }}>
                    <span style={{ fontSize: 13, fontWeight: 800, color: "var(--text-faint)", minWidth: 22 }}>#{i + 1}</span>
                    <div className="workout-info">
                      <div className="workout-title" style={{ fontSize: 14 }}>
                        {entry.display_name || entry.email || "FitTrack user"}{entry.me ? ` ${t("common.you")}` : ""}
                      </div>
                      <div className="stat-bar" style={{ marginTop: 6 }}>
                        <div className="stat-bar-fill" style={{ width: `${entryPct(Number(entry.progress), Number(detail.target))}%`, background: "var(--accent)" }} />
                      </div>
                    </div>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                      {entry.progress} <span className="stat-meta">/ {detail.target}</span>
                    </span>
                    {entry.completed && <span className="badge badge-done">{t("common.done")}</span>}
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>{t("challenges.comments")}</div>
              {commentError && (
                <div className="form-error" role="alert" style={{ marginBottom: 10 }}>
                  <span>{commentError}</span>
                </div>
              )}
              {comments.length === 0 ? (
                <p className="stat-meta" style={{ margin: 0 }}>{t("challenges.noComments")}</p>
              ) : (
                <div className="flex-col" style={{ gap: 8 }}>
                  {comments.map((cm) => (
                    <div key={cm.id} className="workout-item" style={{ padding: "10px 14px" }}>
                      <div className="workout-info">
                        <div className="workout-title" style={{ fontSize: 13 }}>
                          {cm.display_name || cm.email || "FitTrack user"}{cm.mine ? ` ${t("common.you")}` : ""}
                        </div>
                        <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: "3px 0 0", lineHeight: 1.5 }}>
                          {cm.body}
                        </p>
                        <span className="stat-meta">{relativeTime(cm.created_at)}</span>
                      </div>
                      {cm.mine && (
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={t("common.deleteComment", { body: cm.body })}
                          disabled={deletingCommentId === cm.id}
                          onClick={() => void removeComment(cm)}
                        >
                          <Trash2 size={14} color="var(--danger)" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <input
                  className="form-input"
                  style={{ flex: 1 }}
                  placeholder={t("common.commentPlaceholder")}
                  aria-label={t("common.commentLabel")}
                  maxLength={1000}
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void submitComment(); }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!commentDraft.trim() || postingComment}
                  onClick={() => void submitComment()}
                >
                  {postingComment ? t("common.posting") : t("common.post")}
                </button>
              </div>
            </div>

            {friends.length > 0 && (
              <div>
                <div className="stat-label" style={{ marginBottom: 8 }}>{t("challenges.inviteFriend")}</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <select className="form-select" style={{ flex: 1 }} value={inviteFor} onChange={(e) => setInviteFor(e.target.value)} aria-label={t("challenges.friendToInvite")}>
                    <option value="">{t("challenges.chooseFriend")}</option>
                    {friends.map((f) => (
                      <option key={f.user_id} value={f.user_id}>{f.display_name || f.email}</option>
                    ))}
                  </select>
                  <button
                    type="button" className="btn btn-secondary btn-sm"
                    disabled={!inviteFor || busyId === `invite-${detail.id}`}
                    onClick={() => void act(`invite-${detail.id}`, () => inviteToChallenge(detail.id, inviteFor), t("challenges.inviteSendError"))}
                  >
                    {t("challenges.invite")}
                  </button>
                </div>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
              <button
                type="button" className="btn btn-secondary btn-sm"
                disabled={busyId === detail.id}
                onClick={() => void act(detail.id, async () => { await leaveChallenge(detail.id); setDetail(null); }, t("challenges.leaveError"))}
              >
                <LogOut size={14} /> {t("challenges.leave")}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setDetail(null)}>{t("challenges.close")}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
