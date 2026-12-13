/**
 * Stylized front/back body map highlighting an exercise's primary and secondary muscles.
 *
 * The catalog stores a coarse primary group (MUSCLE_GROUPS) plus free-text secondary muscle
 * names, which cannot be drawn literally. This component maps both onto named body regions:
 * the group picks the primary regions (with name-based refinements where the group alone is
 * ambiguous - "Arms" for a kickback is triceps, not biceps; "Legs" for a leg curl is
 * hamstrings, not quads), and each secondary name maps to its region. It is a visualization
 * aid over the catalog data, not an anatomical claim beyond it.
 */

import { useLocale } from "../lib/i18n";

export type MuscleRegion =
  | "chest" | "delts-front" | "delts-back" | "biceps" | "triceps" | "abs"
  | "lats" | "upper-back" | "glutes" | "quads" | "hamstrings" | "calves";

export type RegionRole = "primary" | "secondary";

type MuscleLike = { name: string; muscle_group: string; secondary_muscles: string[] };

const SECONDARY_REGIONS: Record<string, MuscleRegion[]> = {
  triceps: ["triceps"],
  biceps: ["biceps"],
  brachialis: ["biceps"],
  brachioradialis: ["biceps"],
  shoulders: ["delts-front", "delts-back"],
  "rear delts": ["delts-back"],
  chest: ["chest"],
  glutes: ["glutes"],
  hamstrings: ["hamstrings"],
  quadriceps: ["quads"],
  quads: ["quads"],
  calves: ["calves"],
  calf: ["calves"],
  core: ["abs"],
  abdominals: ["abs"],
  "latissimus dorsi": ["lats"],
  lats: ["lats"],
  back: ["lats", "upper-back"],
  arms: ["biceps", "triceps"],
};

/**
 * The region roles an exercise activates. Primary wins over secondary when both name the
 * same region. Name heuristics only subdivide the two ambiguous catalog groups (Arms, Legs);
 * every other group maps directly.
 */
export function muscleRegionRoles(exercise: MuscleLike): Partial<Record<MuscleRegion, RegionRole>> {
  const roles: Partial<Record<MuscleRegion, RegionRole>> = {};
  const primary = (...regions: MuscleRegion[]) => regions.forEach((r) => { roles[r] = "primary"; });
  const secondary = (...regions: MuscleRegion[]) => regions.forEach((r) => {
    if (!roles[r]) roles[r] = "secondary";
  });

  const name = exercise.name.toLowerCase();
  switch (exercise.muscle_group) {
    case "Chest":
      primary("chest");
      break;
    case "Back":
      primary("lats", "upper-back");
      break;
    case "Shoulders":
      primary("delts-front");
      break;
    case "Arms":
      if (name.includes("tricep")) primary("triceps");
      else if (name.includes("curl")) primary("biceps");
      else primary("biceps", "triceps");
      break;
    case "Legs":
      if (name.includes("leg curl")) primary("hamstrings");
      else if (name.includes("glute")) primary("glutes");
      else if (name.includes("calf")) primary("calves");
      else primary("quads");
      break;
    case "Core":
      primary("abs");
      break;
    case "Cardio":
      // Sustained locomotion loads the leg drive and trunk stabilizers.
      primary("quads", "calves");
      secondary("abs");
      break;
    case "Full Body":
      primary("chest", "quads", "delts-front", "biceps", "triceps");
      break;
    case "Mobility":
      // No single prime mover: the listed secondary muscles carry the map.
      break;
    default:
      break;
  }

  for (const muscle of exercise.secondary_muscles) {
    const regions = SECONDARY_REGIONS[muscle.trim().toLowerCase()];
    if (regions) secondary(...regions);
  }
  return roles;
}

const INACTIVE = "#2b3a4f";
const PRIMARY = "#38bdf8";
const SECONDARY_OPACITY = 0.45;

function fill(roles: Partial<Record<MuscleRegion, RegionRole>>, region: MuscleRegion) {
  const role = roles[region];
  return {
    fill: role ? PRIMARY : INACTIVE,
    fillOpacity: role === "secondary" ? SECONDARY_OPACITY : 1,
  };
}

function FrontBody({ roles }: { roles: Partial<Record<MuscleRegion, RegionRole>> }) {
  const { t } = useLocale();
  return (
    <svg viewBox="0 0 100 220" width="84" height="185" role="img" aria-label={t("library.frontView")}>
      <circle cx="50" cy="13" r="8.5" fill={INACTIVE} />
      <rect x="46" y="20" width="8" height="6" fill={INACTIVE} />
      <ellipse cx="27" cy="36" rx="9" ry="11" data-region="delts-front" {...fill(roles, "delts-front")} />
      <ellipse cx="73" cy="36" rx="9" ry="11" data-region="delts-front" {...fill(roles, "delts-front")} />
      <rect x="33" y="27" width="34" height="20" rx="6" data-region="chest" {...fill(roles, "chest")} />
      <rect x="16" y="42" width="10" height="26" rx="5" data-region="biceps" {...fill(roles, "biceps")} />
      <rect x="74" y="42" width="10" height="26" rx="5" data-region="biceps" {...fill(roles, "biceps")} />
      <rect x="15" y="70" width="8" height="24" rx="4" fill={INACTIVE} />
      <rect x="77" y="70" width="8" height="24" rx="4" fill={INACTIVE} />
      <rect x="37" y="49" width="26" height="26" rx="4" data-region="abs" {...fill(roles, "abs")} />
      <rect x="33" y="77" width="34" height="16" rx="4" fill={INACTIVE} />
      <rect x="31" y="95" width="15" height="48" rx="7" data-region="quads" {...fill(roles, "quads")} />
      <rect x="54" y="95" width="15" height="48" rx="7" data-region="quads" {...fill(roles, "quads")} />
      <rect x="33" y="147" width="11" height="42" rx="5" fill={INACTIVE} />
      <rect x="56" y="147" width="11" height="42" rx="5" fill={INACTIVE} />
      <rect x="32" y="191" width="13" height="6" rx="3" fill={INACTIVE} />
      <rect x="55" y="191" width="13" height="6" rx="3" fill={INACTIVE} />
    </svg>
  );
}

function BackBody({ roles }: { roles: Partial<Record<MuscleRegion, RegionRole>> }) {
  const { t } = useLocale();
  return (
    <svg viewBox="0 0 100 220" width="84" height="185" role="img" aria-label={t("library.backView")}>
      <circle cx="50" cy="13" r="8.5" fill={INACTIVE} />
      <rect x="46" y="20" width="8" height="6" fill={INACTIVE} />
      <polygon points="38,22 62,22 68,44 32,44" data-region="upper-back" {...fill(roles, "upper-back")} />
      <ellipse cx="26" cy="36" rx="9" ry="11" data-region="delts-back" {...fill(roles, "delts-back")} />
      <ellipse cx="74" cy="36" rx="9" ry="11" data-region="delts-back" {...fill(roles, "delts-back")} />
      <rect x="15" y="42" width="10" height="26" rx="5" data-region="triceps" {...fill(roles, "triceps")} />
      <rect x="75" y="42" width="10" height="26" rx="5" data-region="triceps" {...fill(roles, "triceps")} />
      <rect x="14" y="70" width="8" height="24" rx="4" fill={INACTIVE} />
      <rect x="78" y="70" width="8" height="24" rx="4" fill={INACTIVE} />
      <path d="M34,46 L66,46 L70,78 L62,98 L38,98 L30,78 Z" data-region="lats" {...fill(roles, "lats")} />
      <ellipse cx="39" cy="106" rx="11" ry="12" data-region="glutes" {...fill(roles, "glutes")} />
      <ellipse cx="61" cy="106" rx="11" ry="12" data-region="glutes" {...fill(roles, "glutes")} />
      <rect x="32" y="120" width="14" height="38" rx="6" data-region="hamstrings" {...fill(roles, "hamstrings")} />
      <rect x="54" y="120" width="14" height="38" rx="6" data-region="hamstrings" {...fill(roles, "hamstrings")} />
      <rect x="34" y="162" width="10" height="36" rx="5" data-region="calves" {...fill(roles, "calves")} />
      <rect x="56" y="162" width="10" height="36" rx="5" data-region="calves" {...fill(roles, "calves")} />
      <rect x="32" y="200" width="13" height="6" rx="3" fill={INACTIVE} />
      <rect x="55" y="200" width="13" height="6" rx="3" fill={INACTIVE} />
    </svg>
  );
}

export function MuscleMap({ exercise }: { exercise: MuscleLike }) {
  const { t } = useLocale();
  const roles = muscleRegionRoles(exercise);
  const primaryNames = Object.entries(roles)
    .filter(([, role]) => role === "primary")
    .map(([region]) => region);
  const secondaryNames = Object.entries(roles)
    .filter(([, role]) => role === "secondary")
    .map(([region]) => region);
  const label = [
    primaryNames.length ? `${t("library.primary")}: ${primaryNames.join(", ")}` : null,
    secondaryNames.length ? `${t("library.secondary")}: ${secondaryNames.join(", ")}` : null,
  ].filter(Boolean).join("; ") || t("library.noPrimary");

  return (
    <figure style={{ margin: 0 }} aria-label={t("library.muscleMapFor", { name: exercise.name, label })}>
      <div style={{ display: "flex", gap: 18, justifyContent: "center" }}>
        <div style={{ textAlign: "center" }}>
          <FrontBody roles={roles} />
          <figcaption style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>{t("library.front")}</figcaption>
        </div>
        <div style={{ textAlign: "center" }}>
          <BackBody roles={roles} />
          <figcaption style={{ fontSize: 11, color: "#64748b", marginTop: 4 }}>{t("library.back")}</figcaption>
        </div>
      </div>
      <div style={{ display: "flex", gap: 16, justifyContent: "center", marginTop: 8, fontSize: 11, color: "#94a3b8" }}>
        <span>
          <span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: PRIMARY, marginRight: 5 }} />
          {t("library.primary")}
        </span>
        <span>
          <span style={{ display: "inline-block", width: 9, height: 9, borderRadius: 2, background: PRIMARY, opacity: SECONDARY_OPACITY, marginRight: 5 }} />
          {t("library.secondary")}
        </span>
      </div>
    </figure>
  );
}
