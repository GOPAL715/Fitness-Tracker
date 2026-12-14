import { useState } from "react";
import { UserCog, ArrowRight } from "lucide-react";
import { apiData, GOALS, FITNESS_LEVELS, EQUIPMENT_OPTIONS, type Profile } from "../lib/api/dataAdapter";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type Props = { profile: Profile; onComplete: () => void };

export default function OnboardingScreen({ profile, onComplete }: Props) {
  const { t } = useLocale();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    display_name: profile.display_name === "Alex Morgan" ? "" : profile.display_name,
    goal: profile.goal || "Build strength",
    fitness_level: profile.fitness_level || "Intermediate",
    equipment: profile.equipment || "Full gym",
    activity_target: profile.activity_target || 4,
    weekly_minutes: profile.weekly_minutes || 180,
  });

  async function save() {
    if (!form.display_name.trim()) {
      setError(t("onboarding.nameRequired"));
      return;
    }
    if (form.activity_target < 1 || form.activity_target > 14) {
      setError(t("onboarding.rangeError"));
      return;
    }
    setSaving(true);
    setError(null);

    try {
      const { error: updateError } = await apiData
        .from("fitness_profile")
        .update({
          display_name: form.display_name.trim(),
          goal: form.goal,
          fitness_level: form.fitness_level,
          equipment: form.equipment,
          activity_target: Number(form.activity_target),
          weekly_minutes: Number(form.weekly_minutes),
        })
        .eq("id", profile.id);
  
      if (updateError) {
        setError(t("onboarding.saveError"));
        return;
      }
      onComplete();
    } catch {
      setError(t("onboarding.saveError"));
    } finally {
      // finally guarantees the button re-enables, even on an unexpected throw.
      setSaving(false);
    }
  }

  return (
    <div className="auth-page" role="main">
      <div className="auth-card auth-card-wide">
        <div className="auth-brand">
          <div className="logo">
            <UserCog size={22} color="var(--accent)" />
          </div>
          <span className="brand-name">{t("onboarding.brand")}</span>
        </div>
        <p className="auth-sub">{t("onboarding.sub")}</p>

        <div className="auth-form">
          {error && <div className="form-error" role="alert"><span>{error}</span></div>}

          <div className="form-group">
            <label className="form-label">{t("onboarding.nameQuestion")}</label>
            <input
              className="form-input"
              placeholder={t("onboarding.namePlaceholder")}
              value={form.display_name}
              onChange={(e) => setForm({ ...form, display_name: e.target.value })}
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label">{t("profile.primaryGoal")}</label>
              <select className="form-select" value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })}>
                {GOALS.map((g) => (
                  <option key={g} value={g}>
                    {t(({ "Lose fat": "profile.goalLoseFat", "Build strength": "profile.goalBuildStrength", "Improve endurance": "profile.goalImproveEndurance", "Stay active": "profile.goalStayActive", "Improve mobility": "profile.goalImproveMobility", "General health": "profile.goalGeneralHealth" })[g] as TranslationKey | undefined ?? (g as TranslationKey), {})}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">{t("profile.fitnessLevel")}</label>
              <select className="form-select" value={form.fitness_level} onChange={(e) => setForm({ ...form, fitness_level: e.target.value })}>
                {FITNESS_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {t(({ Beginner: "profile.levelBeginner", Intermediate: "profile.levelIntermediate", Advanced: "profile.levelAdvanced" })[l] as TranslationKey | undefined ?? (l as TranslationKey), {})}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">{t("profile.equipment")}</label>
            <select className="form-select" value={form.equipment} onChange={(e) => setForm({ ...form, equipment: e.target.value })}>
              {EQUIPMENT_OPTIONS.map((e) => (
                <option key={e} value={e}>
                  {t(({ "Full gym": "profile.equipFullGym", "Home gym": "profile.equipHomeGym", "Dumbbells only": "profile.equipDumbbells", "Bodyweight only": "profile.equipBodyweight", "Outdoor only": "profile.equipOutdoor" })[e] as TranslationKey | undefined ?? (e as TranslationKey), {})}
                </option>
              ))}
            </select>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label">{t("profile.workoutsPerWeek")}</label>
              <input
                className="form-input"
                type="number"
                min={1}
                max={14}
                value={form.activity_target}
                onChange={(e) => setForm({ ...form, activity_target: Number(e.target.value) })}
              />
            </div>
            <div className="form-group">
              <label className="form-label">{t("profile.trainingMinutes")}</label>
              <input
                className="form-input"
                type="number"
                min={30}
                step={15}
                value={form.weekly_minutes}
                onChange={(e) => setForm({ ...form, weekly_minutes: Number(e.target.value) })}
              />
            </div>
          </div>

          <button className="btn auth-submit" onClick={save} disabled={saving}>
            {saving ? t("common.saving") : t("onboarding.startTracking")}
            {!saving && <ArrowRight size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}



