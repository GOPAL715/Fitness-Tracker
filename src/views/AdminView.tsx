import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BadgeCheck, Bell, Camera, DollarSign, Dumbbell, RefreshCw, Sparkles, Users, Utensils } from "lucide-react";
import { SectionHeader, StatTile } from "../components/ui";
import { getAdminOverview, listAdminUsers, type AdminOverview, type AdminUser } from "../lib/api/adminApi";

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
      <div>
        <button className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} /> Refresh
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
          <StatTile label="Users" value={overview.users} icon={<Users size={18} />} color="#38bdf8" />
          <StatTile label="Verified emails" value={overview.verifiedUsers} icon={<BadgeCheck size={18} />} color="#4ade80" />
          <StatTile label="Workout sessions" value={overview.workoutSessions} icon={<Dumbbell size={18} />} color="#fb923c" />
          <StatTile label="Meals" value={overview.meals} icon={<Utensils size={18} />} color="#a78bfa" />
          <StatTile label="Food scans" value={overview.foodScans} icon={<Camera size={18} />} color="#38bdf8" />
          <StatTile label="Reminders" value={overview.reminders} icon={<Bell size={18} />} color="#fbbf24" />
          <StatTile label="AI requests" value={overview.aiRequests} icon={<Sparkles size={18} />} color="#a78bfa" />
          <StatTile label="AI cost (USD)" value={`$${Number(overview.aiCostUsd ?? 0).toFixed(2)}`} icon={<DollarSign size={18} />} color="#4ade80" />
        </div>
      )}

      <div className="card">
        <div style={{ fontSize: 15, fontWeight: 700, color: "#f0f6fc", marginBottom: 12 }}>Accounts</div>
        {loading && <p style={{ color: "#94a3b8", fontSize: 13 }}>Loading accounts…</p>}
        {!loading && users.length === 0 && !error && (
          <p style={{ color: "#94a3b8", fontSize: 13 }}>No accounts found.</p>
        )}
        {users.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "#94a3b8" }}>
                  <th style={{ padding: "6px 8px" }}>Email</th>
                  <th style={{ padding: "6px 8px" }}>Verified</th>
                  <th style={{ padding: "6px 8px" }}>Enabled</th>
                  <th style={{ padding: "6px 8px" }}>Sessions</th>
                  <th style={{ padding: "6px 8px" }}>Meals</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} style={{ borderTop: "1px solid rgba(148,163,184,0.15)" }}>
                    <td style={{ padding: "6px 8px" }}>{user.email}</td>
                    <td style={{ padding: "6px 8px" }}>{user.emailVerified ? "Yes" : "No"}</td>
                    <td style={{ padding: "6px 8px" }}>{user.enabled ? "Yes" : "No"}</td>
                    <td style={{ padding: "6px 8px" }}>{user.workoutSessions}</td>
                    <td style={{ padding: "6px 8px" }}>{user.meals}</td>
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
