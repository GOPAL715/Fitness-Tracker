import { useCallback, useEffect, useState } from "react";
import { Flame } from "lucide-react";
import { EmptyState } from "./ui";
import {
  getCaloriesLeaderboard,
  type CaloriesLeaderboardRow,
  type CaloriesRange,
  type CaloriesScope,
} from "../lib/api/socialApi";
import { useLocale } from "../lib/i18n";

/**
 * Live calories leaderboard: summed canonical daily calories (health syncs, imports
 * and manual metric rows) for the caller plus accepted opted-in friends — or every
 * opted-in profile globally. Recomputed server-side on every load/range change, so
 * newly logged workouts and syncs appear immediately.
 */
export default function CaloriesLeaderboard() {
  const { t } = useLocale();
  const [range, setRange] = useState<CaloriesRange>("week");
  const [scope, setScope] = useState<CaloriesScope>("friends");
  const [rows, setRows] = useState<CaloriesLeaderboardRow[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await getCaloriesLeaderboard(range, scope));
      setError(false);
    } catch {
      setRows([]);
      setError(true);
    }
  }, [range, scope]);

  useEffect(() => { void load(); }, [load]);

  const toggle = (active: boolean) => (active ? "btn btn-sm" : "btn btn-secondary btn-sm");

  return (
    <div>
      <h3 style={{ fontSize: 16, fontWeight: 800, color: "var(--text-primary)", margin: "0 0 10px" }}>
        {t("friends.caloriesTitle")}
      </h3>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }} role="group" aria-label={t("friends.caloriesTitle")}>
        <button type="button" className={toggle(range === "week")} aria-pressed={range === "week"} onClick={() => setRange("week")}>
          {t("friends.caloriesWeek")}
        </button>
        <button type="button" className={toggle(range === "month")} aria-pressed={range === "month"} onClick={() => setRange("month")}>
          {t("friends.caloriesMonth")}
        </button>
        <button type="button" className={toggle(range === "all")} aria-pressed={range === "all"} onClick={() => setRange("all")}>
          {t("friends.caloriesAll")}
        </button>
        <span style={{ flex: 1 }} />
        <button type="button" className={toggle(scope === "friends")} aria-pressed={scope === "friends"} onClick={() => setScope("friends")}>
          {t("friends.caloriesFriends")}
        </button>
        <button type="button" className={toggle(scope === "global")} aria-pressed={scope === "global"} onClick={() => setScope("global")}>
          {t("friends.caloriesEveryone")}
        </button>
      </div>
      {error ? (
        <div className="form-error" role="alert">
          <span>{t("friends.caloriesLoadError")}</span>
        </div>
      ) : rows === null ? (
        <p className="stat-meta" role="status">{t("friends.caloriesLoading")}</p>
      ) : rows.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Flame size={28} color="var(--text-faint)" />}
            title={t("friends.caloriesTitle")}
            message={t("friends.caloriesEmpty")}
          />
        </div>
      ) : (
        <div className="flex-col" style={{ gap: 8 }}>
          {rows.map((row, i) => (
            <div
              key={`${row.name}-${i}`}
              className="workout-item"
              style={{ padding: "10px 14px", ...(row.you ? { borderColor: "var(--accent)" } : {}) }}
            >
              <div className="workout-info">
                <div className="workout-title" style={{ fontSize: 14 }}>
                  {i + 1}. {row.name}
                  {row.you ? ` (${t("friends.caloriesYou")})` : ""}
                </div>
                <div className="workout-meta">
                  <span>{t("friends.caloriesDays", { count: row.days })}</span>
                </div>
              </div>
              <span style={{ fontWeight: 800, color: "var(--text-primary)" }}>
                {row.calories.toLocaleString()} kcal
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
