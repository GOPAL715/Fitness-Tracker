import { Fragment, useCallback, useEffect, useState } from "react";
import { Flame } from "lucide-react";
import { EmptyState } from "./ui";
import {
  getCaloriesLeaderboard,
  type CaloriesLeaderboardRow,
  type CaloriesRange,
  type CaloriesScope,
} from "../lib/api/socialApi";
import { useLocale } from "../lib/i18n";
import { formatLongDate } from "../lib/utils";

/**
 * Live calories leaderboard: summed canonical daily calories (health syncs, imports
 * and manual metric rows) for the caller plus accepted opted-in friends — or every
 * opted-in profile globally. Recomputed server-side on every load/range change, so
 * newly logged workouts and syncs appear immediately.
 */
export default function CaloriesLeaderboard() {
  const { t } = useLocale();
  const [range, setRange] = useState<CaloriesRange>("today");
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
      {range === "today" && (
        <p className="stat-meta" style={{ margin: "0 0 8px" }}>
          {formatLongDate(new Date().toISOString().slice(0, 10))}
        </p>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }} role="group" aria-label={t("friends.caloriesTitle")}>
        <button type="button" className={toggle(range === "today")} aria-pressed={range === "today"} onClick={() => setRange("today")}>
          {t("friends.caloriesToday")}
        </button>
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
            <Fragment key={`${row.name}-${i}`}>
              <div
                className="workout-item"
                style={{ padding: "10px 14px", ...(row.you ? { borderColor: "var(--accent)" } : {}) }}
              >
                <div className="workout-info">
                  <div className="workout-title" style={{ fontSize: 14, display: "flex", alignItems: "center", gap: 8 }}>
                    <span
                      aria-hidden="true"
                      style={{
                        display: "inline-flex", alignItems: "center", justifyContent: "center",
                        width: 26, height: 26, borderRadius: "50%", fontSize: 13, fontWeight: 800, flexShrink: 0,
                        ...(i < 3
                          ? { background: ["#EAB308", "#CBD5E1", "#D97706"][i], color: "#0B1120" }
                          : { border: "1px solid var(--text-faint)", color: "var(--text-muted)" }),
                      }}
                    >
                      {i + 1}
                    </span>
                    <span>
                      {row.name}
                      {row.you ? ` (${t("friends.caloriesYou")})` : ""}
                    </span>
                  </div>
                  <div className="workout-meta">
                    <span>{t("friends.caloriesDays", { count: row.days })}</span>
                  </div>
                </div>
                <span style={{ fontWeight: 800, color: "var(--text-primary)" }}>
                  {row.calories.toLocaleString()} kcal
                </span>
              </div>
              {i === 4 && rows.length > 5 && (
                <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "2px 4px" }} aria-hidden="true">
                  <span style={{ flex: 1, height: 1, background: "var(--text-faint)", opacity: 0.4 }} />
                  <span className="stat-meta">{t("friends.caloriesTop5")}</span>
                  <span style={{ flex: 1, height: 1, background: "var(--text-faint)", opacity: 0.4 }} />
                </div>
              )}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
