import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BadgeCheck, Bell, Camera, DollarSign, Dumbbell, RefreshCw, Sparkles, Users, Utensils } from "lucide-react";
import { SectionHeader, StatTile } from "../components/ui";
import {
  deleteAdminUser, downloadAdminBackup, getAdminOverview, listAdminUsers, updateAdminUser,
  type AdminOverview, type AdminUser,
} from "../lib/api/adminApi";
import { useLocale } from "../lib/i18n";

/**
 * Deployment administration: aggregate counts and the account list.
 *
 * <p>Rendered only when App learned the caller is an admin; the API re-checks on every request,
 * so a non-admin who somehow reaches this view gets the error state below, not data.
 */
export default function AdminView() {
  const { t } = useLocale();
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  async function act(user: AdminUser, work: () => Promise<unknown>) {
    setBusyId(user.id);
    setError(null);
    try {
      await work();
      setConfirmDeleteId(null);
      await load();
    } catch {
      setError(t("admin.actionError"));
    } finally {
      setBusyId(null);
    }
  }

  async function downloadBackup() {
    setError(null);
    try {
      const data = await downloadAdminBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "ai-fittrack-backup.json";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(t("admin.backupError"));
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [totals, accounts] = await Promise.all([getAdminOverview(), listAdminUsers()]);
      setOverview(totals);
      setUsers(accounts);
    } catch {
      setError(t("admin.loadError"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex-col">
      <SectionHeader title={t("admin.title")} subtitle={t("admin.subtitle")} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} /> {t("admin.refresh")}
        </button>
        <button className="btn btn-secondary btn-sm" onClick={() => void downloadBackup()}>
          {t("admin.backup")}
        </button>
      </div>

      {error && (
        <div className="form-error" role="alert">
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      {overview && (
        <div className="stats-grid">
          <StatTile label={t("admin.statUsers")} value={overview.users} icon={<Users size={18} />} color="var(--accent)" />
          <StatTile label={t("admin.statVerified")} value={overview.verifiedUsers} icon={<BadgeCheck size={18} />} color="var(--success)" />
          <StatTile label={t("admin.statSessions")} value={overview.workoutSessions} icon={<Dumbbell size={18} />} color="var(--warning)" />
          <StatTile label={t("admin.statMeals")} value={overview.meals} icon={<Utensils size={18} />} color="var(--violet)" />
          <StatTile label={t("admin.statScans")} value={overview.foodScans} icon={<Camera size={18} />} color="var(--accent)" />
          <StatTile label={t("admin.statReminders")} value={overview.reminders} icon={<Bell size={18} />} color="var(--amber)" />
          <StatTile label={t("admin.statAi")} value={overview.aiRequests} icon={<Sparkles size={18} />} color="var(--violet)" />
          <StatTile label={t("admin.statAiCost")} value={`$${Number(overview.aiCostUsd ?? 0).toFixed(2)}`} icon={<DollarSign size={18} />} color="var(--success)" />
        </div>
      )}

      <div className="card">
        <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", marginBottom: 12 }}>{t("admin.accounts")}</div>
        {loading && <p style={{ color: "var(--text-muted)", fontSize: 13 }}>{t("admin.loading")}</p>}
        {!loading && users.length === 0 && !error && (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>{t("admin.empty")}</p>
        )}
        {users.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--text-muted)" }}>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colEmail")}</th>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colVerified")}</th>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colEnabled")}</th>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colPlan")}</th>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colAdmin")}</th>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colSessions")}</th>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colMeals")}</th>
                  <th style={{ padding: "6px 8px" }}>{t("admin.colActions")}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} style={{ borderTop: "1px solid color-mix(in srgb, var(--text-muted) 15%, transparent)" }}>
                    <td style={{ padding: "6px 8px" }}>{user.email}</td>
                    <td style={{ padding: "6px 8px" }}>{user.emailVerified ? t("admin.yes") : t("admin.no")}</td>
                    <td style={{ padding: "6px 8px" }}>{user.enabled ? t("admin.yes") : t("admin.no")}</td>
                    <td style={{ padding: "6px 8px" }}>{(user.plan ?? "free") === "pro" ? t("admin.planPro") : (user.plan ?? "free") === "free" ? t("admin.planFree") : (user.plan ?? "free")}</td>
                    <td style={{ padding: "6px 8px" }}>{user.admin ? t("admin.yes") : t("admin.no")}</td>
                    <td style={{ padding: "6px 8px" }}>{user.workoutSessions}</td>
                    <td style={{ padding: "6px 8px" }}>{user.meals}</td>
                    <td style={{ padding: "6px 8px" }}>
                      {confirmDeleteId === user.id ? (
                        <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ color: "var(--danger-strong)" }}>{t("admin.deleteConfirm")}</span>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => deleteAdminUser(user.id))}>
                            {t("admin.confirmDelete")}
                          </button>
                          <button className="btn btn-secondary btn-sm" onClick={() => setConfirmDeleteId(null)}>
                            {t("common.cancel")}
                          </button>
                        </span>
                      ) : (
                        <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => updateAdminUser(user.id, { enabled: !user.enabled }))}>
                            {user.enabled ? t("admin.disable") : t("admin.enable")}
                          </button>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => updateAdminUser(user.id, { admin: !user.admin }))}>
                            {user.admin ? t("admin.removeAdmin") : t("admin.makeAdmin")}
                          </button>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => updateAdminUser(user.id, { plan: user.plan === "pro" ? "free" : "pro" }))}>
                            {user.plan === "pro" ? t("admin.setFree") : t("admin.setPro")}
                          </button>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => setConfirmDeleteId(user.id)}>
                            {t("admin.delete")}
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
