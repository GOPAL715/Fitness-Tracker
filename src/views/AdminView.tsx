import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BadgeCheck, Bell, Camera, DollarSign, Dumbbell, RefreshCw, Sparkles, Users, Utensils } from "lucide-react";
import { SectionHeader, StatTile } from "../components/ui";
import {
  deleteAdminUser, downloadAdminBackup, getAdminOverview, listAdminUsers, updateAdminUser,
  type AdminOverview, type AdminUser,
} from "../lib/api/adminApi";

/**
 * Deployment administration: aggregate counts and the account list.
 *
 * <p>Rendered only when App learned the caller is an admin; the API re-checks on every request,
 * so a non-admin who somehow reaches this view gets the error state below, not data.
 */
export default function AdminView() {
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
      setError("That admin action could not be completed. Nothing was changed for this account.");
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
      setError("The backup could not be prepared. Please try again.");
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
      setError("Admin data could not be loaded. Your account may not have admin access on this deployment.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="flex-col">
      <SectionHeader title="Admin" subtitle="Deployment-wide accounts and usage" />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} /> Refresh
        </button>
        <button className="btn btn-secondary btn-sm" onClick={() => void downloadBackup()}>
          Download backup (JSON)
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
          <StatTile label="Users" value={overview.users} icon={<Users size={18} />} color="var(--accent)" />
          <StatTile label="Verified emails" value={overview.verifiedUsers} icon={<BadgeCheck size={18} />} color="var(--success)" />
          <StatTile label="Workout sessions" value={overview.workoutSessions} icon={<Dumbbell size={18} />} color="var(--warning)" />
          <StatTile label="Meals" value={overview.meals} icon={<Utensils size={18} />} color="var(--violet)" />
          <StatTile label="Food scans" value={overview.foodScans} icon={<Camera size={18} />} color="var(--accent)" />
          <StatTile label="Reminders" value={overview.reminders} icon={<Bell size={18} />} color="var(--amber)" />
          <StatTile label="AI requests" value={overview.aiRequests} icon={<Sparkles size={18} />} color="var(--violet)" />
          <StatTile label="AI cost (USD)" value={`$${Number(overview.aiCostUsd ?? 0).toFixed(2)}`} icon={<DollarSign size={18} />} color="var(--success)" />
        </div>
      )}

      <div className="card">
        <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", marginBottom: 12 }}>Accounts</div>
        {loading && <p style={{ color: "var(--text-muted)", fontSize: 13 }}>Loading accounts…</p>}
        {!loading && users.length === 0 && !error && (
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>No accounts found.</p>
        )}
        {users.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--text-muted)" }}>
                  <th style={{ padding: "6px 8px" }}>Email</th>
                  <th style={{ padding: "6px 8px" }}>Verified</th>
                  <th style={{ padding: "6px 8px" }}>Enabled</th>
                  <th style={{ padding: "6px 8px" }}>Plan</th>
                  <th style={{ padding: "6px 8px" }}>Admin</th>
                  <th style={{ padding: "6px 8px" }}>Sessions</th>
                  <th style={{ padding: "6px 8px" }}>Meals</th>
                  <th style={{ padding: "6px 8px" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} style={{ borderTop: "1px solid color-mix(in srgb, var(--text-muted) 15%, transparent)" }}>
                    <td style={{ padding: "6px 8px" }}>{user.email}</td>
                    <td style={{ padding: "6px 8px" }}>{user.emailVerified ? "Yes" : "No"}</td>
                    <td style={{ padding: "6px 8px" }}>{user.enabled ? "Yes" : "No"}</td>
                    <td style={{ padding: "6px 8px" }}>{user.plan ?? "free"}</td>
                    <td style={{ padding: "6px 8px" }}>{user.admin ? "Yes" : "No"}</td>
                    <td style={{ padding: "6px 8px" }}>{user.workoutSessions}</td>
                    <td style={{ padding: "6px 8px" }}>{user.meals}</td>
                    <td style={{ padding: "6px 8px" }}>
                      {confirmDeleteId === user.id ? (
                        <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                          <span style={{ color: "var(--danger-strong)" }}>Delete this account?</span>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => deleteAdminUser(user.id))}>
                            Confirm delete
                          </button>
                          <button className="btn btn-secondary btn-sm" onClick={() => setConfirmDeleteId(null)}>
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => updateAdminUser(user.id, { enabled: !user.enabled }))}>
                            {user.enabled ? "Disable" : "Enable"}
                          </button>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => updateAdminUser(user.id, { admin: !user.admin }))}>
                            {user.admin ? "Remove admin" : "Make admin"}
                          </button>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => void act(user, () => updateAdminUser(user.id, { plan: user.plan === "pro" ? "free" : "pro" }))}>
                            {user.plan === "pro" ? "Set Free" : "Set Pro"}
                          </button>
                          <button className="btn btn-secondary btn-sm" disabled={busyId !== null}
                            onClick={() => setConfirmDeleteId(user.id)}>
                            Delete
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
