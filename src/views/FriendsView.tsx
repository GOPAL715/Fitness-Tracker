import { useCallback, useEffect, useState } from "react";
import { Search, UserPlus, UserMinus, Check, X, MessageCircle, Trash2 } from "lucide-react";
import { EmptyState, SectionHeader } from "../components/ui";
import CaloriesLeaderboard from "../components/CaloriesLeaderboard";
import {
  acceptFriendRequest, declineFriendRequest, deleteActivityComment, getFriendsActivity,
  getFriendsOverview, listActivityComments, postActivityComment, removeFriend,
  searchFriends, sendFriendRequest,
  type ActivityComment, type FriendActivity, type FriendRef, type FriendRequestRef,
  type FriendSearchResult, type FriendsOverview,
} from "../lib/api/socialApi";
import { ApiError } from "../lib/api/apiClient";
import { formatDate, relativeTime } from "../lib/utils";
import { useLocale } from "../lib/i18n";

function displayOf(person: FriendRef): string {
  return person.display_name?.trim() || person.email || "FitTrack user";
}

function activityAuthorOf(a: FriendActivity): string {
  return a.display_name?.trim() || a.email || "FitTrack user";
}

function failureMessage(e: unknown, fallback: string): string {
  return e instanceof ApiError && e.message ? e.message : fallback;
}

export default function FriendsView() {
  const { t } = useLocale();
  const [overview, setOverview] = useState<FriendsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [results, setResults] = useState<FriendSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [activity, setActivity] = useState<FriendActivity[]>([]);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [commentsBySession, setCommentsBySession] = useState<Record<string, ActivityComment[]>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentErrors, setCommentErrors] = useState<Record<string, string>>({});
  const [postingSessionId, setPostingSessionId] = useState<string | null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOverview(await getFriendsOverview());
    } catch {
      setError(t("friends.loadError"));
    } finally {
      setLoading(false);
    }
    // The activity feed is secondary: its failure must not blank the friends list.
    try {
      setActivity(await getFriendsActivity());
      setActivityError(null);
    } catch {
      setActivity([]);
      setActivityError(t("friends.activityLoadError"));
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  async function toggleComments(item: FriendActivity) {
    const sessionId = item.session_id;
    if (expandedSessionId === sessionId) {
      setExpandedSessionId(null);
      return;
    }
    setExpandedSessionId(sessionId);
    setCommentErrors((prev) => ({ ...prev, [sessionId]: "" }));
    try {
      const list = await listActivityComments(sessionId);
      setCommentsBySession((prev) => ({ ...prev, [sessionId]: list }));
    } catch (e) {
      setCommentsBySession((prev) => ({ ...prev, [sessionId]: [] }));
      setCommentErrors((prev) => ({
        ...prev,
        [sessionId]: failureMessage(e, t("common.commentsLoadError")),
      }));
    }
  }

  async function submitActivityComment(item: FriendActivity) {
    const sessionId = item.session_id;
    const body = (commentDrafts[sessionId] ?? "").trim();
    if (!body) return;
    setPostingSessionId(sessionId);
    setCommentErrors((prev) => ({ ...prev, [sessionId]: "" }));
    try {
      const created = await postActivityComment(sessionId, body);
      setCommentsBySession((prev) => ({
        ...prev,
        [sessionId]: [...(prev[sessionId] ?? []), created],
      }));
      setCommentDrafts((prev) => ({ ...prev, [sessionId]: "" }));
      setActivity((prev) => prev.map((a) =>
        a.session_id === sessionId ? { ...a, comment_count: a.comment_count + 1 } : a));
    } catch (e) {
      setCommentErrors((prev) => ({
        ...prev,
        [sessionId]: failureMessage(e, t("common.commentPostError")),
      }));
    } finally {
      setPostingSessionId(null);
    }
  }

  async function removeActivityComment(item: FriendActivity, comment: ActivityComment) {
    const sessionId = item.session_id;
    setDeletingCommentId(comment.id);
    setCommentErrors((prev) => ({ ...prev, [sessionId]: "" }));
    try {
      await deleteActivityComment(sessionId, comment.id);
      setCommentsBySession((prev) => ({
        ...prev,
        [sessionId]: (prev[sessionId] ?? []).filter((c) => c.id !== comment.id),
      }));
      setActivity((prev) => prev.map((a) =>
        a.session_id === sessionId
          ? { ...a, comment_count: Math.max(0, a.comment_count - 1) }
          : a));
    } catch (e) {
      setCommentErrors((prev) => ({
        ...prev,
        [sessionId]: failureMessage(e, t("common.commentDeleteError")),
      }));
    } finally {
      setDeletingCommentId(null);
    }
  }

  async function act(key: string, action: () => Promise<unknown>, failure: string) {
    setBusyId(key);
    setError(null);
    try {
      await action();
      await load();
      if (results) setResults(await searchFriends(email));
    } catch (e) {
      setError(failureMessage(e, failure));
    } finally {
      setBusyId(null);
    }
  }

  async function doSearch() {
    if (!email.trim()) return;
    setSearching(true);
    setError(null);
    try {
      setResults(await searchFriends(email));
    } catch {
      setError(t("friends.searchError"));
      setResults(null);
    } finally {
      setSearching(false);
    }
  }

  if (loading) {
    return (
      <div className="loading-wrap" style={{ minHeight: 240 }} role="status" aria-live="polite">
        <div className="spinner" />
        <p className="loading-text">{t("friends.loading")}</p>
      </div>
    );
  }

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <SectionHeader title={t("friends.title")} subtitle={t("friends.subtitle")} />
      {error && <div className="form-error" role="alert"><span>{error}</span></div>}

      <div className="card">
        <div className="stat-label" style={{ marginBottom: 8 }}>{t("friends.findByEmail")}</div>
        <div style={{ display: "flex", gap: 8 }}>
          <div style={{ position: "relative", flex: 1 }}>
            <Search size={16} color="var(--text-faint)" style={{ position: "absolute", left: 12, top: 12 }} />
            <input
              className="form-input"
              style={{ paddingLeft: 36 }}
              placeholder="teammate@example.com"
              aria-label={t("friends.emailLabel")}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void doSearch(); }}
            />
          </div>
          <button type="button" className="btn" onClick={() => void doSearch()} disabled={searching}>
            {searching ? t("friends.searching") : t("friends.search")}
          </button>
        </div>
        {results !== null && (
          <div className="flex-col" style={{ gap: 8, marginTop: 12 }}>
            {results.length === 0 && (
              <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0 }}>
                {t("friends.noExactEmail")}
              </p>
            )}
            {results.map((r) => (
              <div key={r.user_id} className="workout-item" style={{ padding: "10px 14px" }}>
                <div className="workout-info">
                  <div className="workout-title" style={{ fontSize: 14 }}>{displayOf(r)}</div>
                  <div className="workout-meta"><span>{r.email}</span></div>
                </div>
                {r.status === "none" && (
                  <button
                    type="button" className="btn btn-sm"
                    disabled={busyId === r.user_id}
                    onClick={() => void act(r.user_id, () => sendFriendRequest(r.user_id), t("friends.sendError"))}
                  >
                    <UserPlus size={14} /> {t("friends.addFriend")}
                  </button>
                )}
                {r.status === "outgoing" && <span className="badge badge-pending">{t("friends.requestSent")}</span>}
                {r.status === "friends" && <span className="badge badge-done">{t("friends.friendsBadge")}</span>}
                {r.status === "incoming" && r.request_id && (
                  <span style={{ display: "inline-flex", gap: 6 }}>
                    <button type="button" className="btn btn-sm" disabled={busyId === r.user_id}
                      onClick={() => void act(r.user_id, () => acceptFriendRequest(r.request_id!), t("friends.acceptError"))}>
                      <Check size={14} /> {t("common.accept")}
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busyId === r.user_id}
                      onClick={() => void act(r.user_id, () => declineFriendRequest(r.request_id!), t("friends.declineError"))}>
                      <X size={14} /> {t("common.decline")}
                    </button>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {overview && overview.incoming.length > 0 && (
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: "0 0 10px" }}>
            {t("friends.requests")} <span style={{ color: "var(--text-faint)", fontWeight: 600 }}>· {overview.incoming.length}</span>
          </h3>
          <div className="flex-col" style={{ gap: 8 }}>
            {overview.incoming.map((req: FriendRequestRef) => (
              <div key={req.request_id} className="workout-item" style={{ padding: "10px 14px" }}>
                <div className="workout-info">
                  <div className="workout-title" style={{ fontSize: 14 }}>{displayOf(req)}</div>
                  <div className="workout-meta"><span>{req.email}</span></div>
                </div>
                <span style={{ display: "inline-flex", gap: 6 }}>
                  <button type="button" className="btn btn-sm" disabled={busyId === req.request_id}
                    onClick={() => void act(req.request_id, () => acceptFriendRequest(req.request_id), t("friends.acceptError"))}>
                    <Check size={14} /> {t("common.accept")}
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busyId === req.request_id}
                    onClick={() => void act(req.request_id, () => declineFriendRequest(req.request_id), t("friends.declineError"))}>
                    <X size={14} /> {t("common.decline")}
                  </button>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: "0 0 10px" }}>
          {t("friends.yourFriends")} {overview && <span style={{ color: "var(--text-faint)", fontWeight: 600 }}>· {overview.friends.length}</span>}
        </h3>
        {!overview || overview.friends.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<UserPlus size={28} color="var(--text-faint)" />}
              title={t("friends.noFriendsTitle")}
              message={t("friends.noFriendsMsg")}
            />
          </div>
        ) : (
          <div className="flex-col" style={{ gap: 8 }}>
            {overview.friends.map((f) => (
              <div key={f.user_id} className="workout-item" style={{ padding: "10px 14px" }}>
                <div className="workout-info">
                  <div className="workout-title" style={{ fontSize: 14 }}>{displayOf(f)}</div>
                  <div className="workout-meta"><span>{f.email}</span></div>
                </div>
                <button
                  type="button" className="btn btn-secondary btn-sm"
                  disabled={busyId === f.user_id}
                  aria-label={t("friends.removePerson", { name: displayOf(f) })}
                  onClick={() => void act(f.user_id, () => removeFriend(f.user_id), t("friends.removeError"))}
                >
                  <UserMinus size={14} /> {t("friends.remove")}
                </button>
              </div>
            ))}
          </div>
        )}
        {overview && overview.outgoing.length > 0 && (
          <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "12px 0 0" }}>
            {t("friends.waitingFor", { names: overview.outgoing.map(displayOf).join(", ") })}
          </p>
        )}
      </div>

      <CaloriesLeaderboard />

      {overview && overview.friends.length > 0 && (
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: "0 0 10px" }}>
            {t("friends.activityTitle")}
          </h3>
          {activityError && (
            <div className="form-error" role="alert" style={{ marginBottom: 10 }}>
              <span>{activityError}</span>
            </div>
          )}
          {activity.length === 0 && !activityError ? (
            <div className="card">
              <EmptyState
                icon={<MessageCircle size={28} color="var(--text-faint)" />}
                title={t("friends.activityEmptyTitle")}
                message={t("friends.activityEmptyMsg")}
              />
            </div>
          ) : (
            <div className="flex-col" style={{ gap: 8 }}>
              {activity.map((item) => {
                const expanded = expandedSessionId === item.session_id;
                const list = commentsBySession[item.session_id] ?? [];
                const draft = commentDrafts[item.session_id] ?? "";
                const cerr = commentErrors[item.session_id];
                return (
                  <div key={item.session_id} className="workout-item" style={{ padding: "10px 14px", alignItems: "flex-start" }}>
                    <div className="workout-info">
                      <div className="workout-title" style={{ fontSize: 14 }}>
                        {activityAuthorOf(item)} · {item.title}
                      </div>
                      <div className="workout-meta">
                        <span>{formatDate(item.activity_date.slice(0, 10))}</span>
                        {item.duration_minutes !== null && item.duration_minutes !== undefined && (
                          <span>{t("common.minutesShort", { count: item.duration_minutes })}</span>
                        )}
                        {item.workout_type && <span>{item.workout_type}</span>}
                      </div>
                      {expanded && (
                        <div className="flex-col" style={{ gap: 8, marginTop: 10 }}>
                          {cerr && (
                            <div className="form-error" role="alert">
                              <span>{cerr}</span>
                            </div>
                          )}
                          {list.length === 0 && !cerr && (
                            <p className="stat-meta" style={{ margin: 0 }}>{t("friends.noCommentsYet")}</p>
                          )}
                          {list.map((cm) => (
                            <div key={cm.id} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                              <p style={{ flex: 1, fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.5 }}>
                                <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>
                                  {cm.display_name || cm.email || "FitTrack user"}{cm.mine ? ` ${t("common.you")}` : ""}
                                </span>{" "}
                                {cm.body}{" "}
                                <span className="stat-meta">· {relativeTime(cm.created_at)}</span>
                              </p>
                              {cm.mine && (
                                <button
                                  type="button"
                                  className="icon-btn"
                                  aria-label={t("common.deleteComment", { body: cm.body })}
                                  disabled={deletingCommentId === cm.id}
                                  onClick={() => void removeActivityComment(item, cm)}
                                >
                                  <Trash2 size={14} color="var(--danger)" />
                                </button>
                              )}
                            </div>
                          ))}
                          <div style={{ display: "flex", gap: 8 }}>
                            <input
                              className="form-input"
                              style={{ flex: 1 }}
                              placeholder={t("common.commentPlaceholder")}
                              aria-label={t("friends.commentOn", { title: item.title })}
                              maxLength={1000}
                              value={draft}
                              onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [item.session_id]: e.target.value }))}
                              onKeyDown={(e) => { if (e.key === "Enter") void submitActivityComment(item); }}
                            />
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={!draft.trim() || postingSessionId === item.session_id}
                              onClick={() => void submitActivityComment(item)}
                            >
                              {postingSessionId === item.session_id ? t("common.posting") : t("common.post")}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      aria-expanded={expanded}
                      aria-label={t("friends.commentsOn", { title: item.title })}
                      onClick={() => void toggleComments(item)}
                    >
                      <MessageCircle size={14} /> {item.comment_count}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
