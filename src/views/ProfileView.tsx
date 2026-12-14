import { useCallback, useEffect, useRef, useState } from "react";
import { disablePush, enablePush, pushSupport, pushExplainText } from "../lib/push/pushSubscription";
import type { SupportState } from "../lib/push/pushSubscription";
import {
  Target,
  Bell,
  ShieldCheck,
  Save,
  CheckCircle2,
  AlertTriangle,
  Info,
  Lightbulb,
  Trophy,
  UserCog,
  Sparkles,
  Settings,
} from "lucide-react";
import {
 GOALS,
  FITNESS_LEVELS,
  EQUIPMENT_OPTIONS,
  type Profile,
  type HealthDevice,
  type CoachNotification,
} from "../lib/domain";
import { SectionHeader, EmptyState } from "../components/ui";
import { HealthIntegrationsPanel } from "../components/HealthIntegrationsPanel";
import { useAuth } from "../lib/auth";
import { apiData } from "../lib/api/dataAdapter";
import { apiClient, apiClientBlob, json } from "../lib/api/apiClient";
import {
  authError, changePassword, confirmTotp, disableTotp, listSessions, resendVerification,
  revokeSession, setupTotp, type AuthSessionInfo,
} from "../lib/api/auth";
import { createCheckout } from "../lib/api/billingApi";
import { isRunningInNativeShell } from "../lib/nativeShell";
import { biometricAvailable, isBiometricLockEnabled, setBiometricLockEnabled } from "../lib/biometricLock";
import { diagnosticsExport } from "../lib/diagnostics";
import { createCalendarToken, revokeCalendarToken } from "../lib/api/calendarFeedApi";
import { fromDisplayWeight, normalizeUnits, toDisplayWeight, weightUnit } from "../lib/units";
import { useLocale } from "../lib/i18n";
import { translate, type TranslationKey } from "../lib/locales/en";
import { appleHealthToCsv } from "../lib/appleHealth";

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

type Props = {
  profile: Profile | null;
  devices: HealthDevice[];
  notifications: CoachNotification[];
  onRefresh: () => void;
  /**
   * Phase 18: routes to the full notification settings centre.
   *
   * <p>Optional so existing consumers keep rendering unchanged; when absent the summary card omits
   * the link rather than offering a dead button.
   */
  onOpenNotificationSettings?: () => void;
  /** Called after the account is deleted (App wires sign-out). */
  onAccountDeleted?: () => void | Promise<unknown>;
  /** Billing state from App (config-gated); absent hides the subscription card entirely. */
  billing?: { enabled: boolean; plan: string; status: string; currentPeriodEnd?: string | null } | null;
};

const kindIcon = {
  win: <Trophy size={16} color="var(--amber)" />,
  warning: <AlertTriangle size={16} color="var(--warning)" />,
  tip: <Lightbulb size={16} color="var(--accent)" />,
  info: <Info size={16} color="var(--text-muted)" />,
};

/** Every editable profile field, as the form holds it. */
type ProfileForm = {
  display_name: string;
  goal: string;
  fitness_level: string;
  equipment: string;
  limitations: string;
  activity_target: number;
  weekly_minutes: number;
  sleep_target_hours: number;
  step_target: number;
  calorie_target: number;
  protein_target_g: number;
  water_target_oz: number;
  target_weight_lb: number;
  units: string;
  leaderboard_opt_in: boolean;
};

/**
 * The server row, falling back to the application defaults.
 *
 * <p>Exported so the component and its tests agree on one definition of "no value yet" rather than
 * scattering default literals through the view.
 */
export function profileToForm(profile: Profile | null): ProfileForm {
  return {
    display_name: profile?.display_name ?? "",
    goal: profile?.goal ?? "Build strength",
    fitness_level: profile?.fitness_level ?? "Intermediate",
    equipment: profile?.equipment ?? "Full gym",
    limitations: profile?.limitations ?? "None",
    activity_target: profile?.activity_target ?? 4,
    weekly_minutes: profile?.weekly_minutes ?? 180,
    sleep_target_hours: profile?.sleep_target_hours ?? 8,
    step_target: profile?.step_target ?? 10000,
    calorie_target: profile?.calorie_target ?? 2400,
    protein_target_g: profile?.protein_target_g ?? 150,
    water_target_oz: profile?.water_target_oz ?? 100,
    target_weight_lb: profile?.target_weight_lb ?? 175,
    units: profile?.units ?? "imperial",
    leaderboard_opt_in: profile?.leaderboard_opt_in ?? false,
  };
}

/** The numeric fields the form owns, always sent as numbers rather than raw input strings. */
const NUMERIC_FIELDS = [
  "activity_target",
  "weekly_minutes",
  "sleep_target_hours",
  "step_target",
  "calorie_target",
  "protein_target_g",
  "water_target_oz",
  "target_weight_lb",
] as const;

/** The exact PUT body, matching the backend's writable column set. */
export function formToPayload(form: ProfileForm): Record<string, string | number | boolean> {
  const payload: Record<string, string | number | boolean> = { ...form };
  for (const field of NUMERIC_FIELDS) payload[field] = Number(form[field]);
  return payload;
}

/** One numeric rule, mirroring a bound the server also enforces. */
type Rule = { field: keyof ProfileForm; label: string; labelKey: TranslationKey; min: number; max?: number };

/**
 * The numeric bounds of the profile form, matching OwnedResourceService's BOUNDS table.
 *
 * <p>Duplicated deliberately rather than fetched: the point is to reject an out-of-range value
 * before a round trip, and the server still has the final word - anything these rules do not
 * cover arrives as a 400 and is shown with the server's own message.
 */
const PROFILE_BOUNDS: Rule[] = [
  { field: "activity_target", label: "Workouts per week", labelKey: "profile.ruleWorkouts", min: 1, max: 14 },
  { field: "weekly_minutes", label: "Training minutes per week", labelKey: "profile.ruleMinutes", min: 30 },
  { field: "sleep_target_hours", label: "Sleep target (hours)", labelKey: "profile.ruleSleep", min: 0, max: 24 },
  { field: "step_target", label: "Daily step target", labelKey: "profile.ruleSteps", min: 1 },
  { field: "calorie_target", label: "Daily calorie target", labelKey: "profile.ruleCalories", min: 0 },
  { field: "protein_target_g", label: "Daily protein target (g)", labelKey: "profile.ruleProtein", min: 0 },
  { field: "water_target_oz", label: "Daily water target (oz)", labelKey: "profile.ruleWater", min: 0 },
];

/**
 * The first violated bound, phrased for the person filling the form, or null when valid.
 * Without a translator the English wording is preserved exactly (existing callers/tests).
 */
export function validateForm(form: ProfileForm, tr?: Translate): string | null {
  const t: Translate = tr ?? ((key, vars) => translate("en", key, vars));
  for (const rule of PROFILE_BOUNDS) {
    const value = Number(form[rule.field]);
    const label = tr ? t(rule.labelKey) : rule.label;
    if (!Number.isFinite(value)) return tr ? t("profile.ruleNumber", { label }) : `${rule.label} must be a number.`;
    if (value < rule.min) {
      return rule.min === 0
        ? (tr ? t("profile.ruleNegative", { label }) : `${rule.label} cannot be negative.`)
        : (tr ? t("profile.ruleAtLeast", { label, min: rule.min }) : `${rule.label} must be at least ${rule.min}.`);
    }
    if (rule.max !== undefined && value > rule.max) {
      return tr ? t("profile.ruleAtMost", { label, max: rule.max }) : `${rule.label} must be at most ${rule.max}.`;
    }
  }
  return null;
}

export default function ProfileView({ profile, devices, notifications, onRefresh, onOpenNotificationSettings, onAccountDeleted, billing }: Props) {
  const { t } = useLocale();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pushState, setPushState] = useState<SupportState>("default");
const [pushBusy, setPushBusy] = useState(false);
/** Phase 18: the outcome of the last push action, in plain words, success or failure. */
const [pushNotice, setPushNotice] = useState<string | null>(null);
  const { session, user: authUser, signOut, signOutEverywhere } = useAuth();
  const [accountBusy, setAccountBusy] = useState<"export" | "delete" | "verify" | "avatar" | "import" | "csv" | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!authUser?.hasAvatar) return;
    let active = true;
    apiClientBlob("/me/avatar")
      .then((blob) => { if (active) setAvatarUrl(URL.createObjectURL(blob)); })
      .catch(() => { /* no preview; initials placeholder stays */ });
    return () => { active = false; };
  }, [authUser?.hasAvatar]);

  async function uploadAvatar(file: File) {
    setAccountBusy("avatar");
    setAccountError(null);
    setAccountNotice(null);
    try {
      const form = new FormData();
      form.append("file", file);
      await apiClient("/me/avatar", { method: "PUT", body: form });
      setAvatarUrl(URL.createObjectURL(file));
      setAccountNotice(t("profile.avatarUpdated"));
    } catch {
      setAccountError(t("profile.avatarInvalid"));
    } finally {
      setAccountBusy(null);
    }
  }

  async function removeAvatar() {
    setAccountBusy("avatar");
    setAccountError(null);
    setAccountNotice(null);
    try {
      await apiClient("/me/avatar", { method: "DELETE" });
      if (avatarUrl) URL.revokeObjectURL(avatarUrl);
      setAvatarUrl(null);
      setAccountNotice(t("profile.avatarRemoved"));
    } catch {
      setAccountError(t("profile.avatarRemoveError"));
    } finally {
      setAccountBusy(null);
    }
  }

  async function importAppleHealth(file: File) {
    setAccountBusy("import");
    setAccountError(null);
    setAccountNotice(null);
    try {
      const { csv, days } = appleHealthToCsv(await file.text());
      if (days === 0) throw new Error("empty");
      const converted = new File([csv], "apple-health-daily.csv", { type: "text/csv" });
      setAccountBusy(null);
      await importMetricsCsv(converted);
    } catch {
      setAccountBusy(null);
      setAccountError(t("profile.appleHealthError"));
    }
  }

  async function importMetricsCsv(file: File) {
    setAccountBusy("import");
    setAccountError(null);
    setAccountNotice(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const result = await apiClient<{ imported: number; skipped: number; errors?: { row: number; message: string }[] }>(
        "/me/import/metrics", { method: "POST", body: form });
      const firstError = result.errors?.[0];
      setAccountNotice(
        t("profile.importDone", { imported: result.imported, skipped: result.skipped }) +
        (firstError ? t("profile.importFirstProblem", { row: firstError.row, message: firstError.message }) : ""));
      onRefresh();
    } catch {
      setAccountError(t("profile.importError"));
    } finally {
      setAccountBusy(null);
    }
  }
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [billingNotice, setBillingNotice] = useState<string | null>(null);
  const [billingBusy, setBillingBusy] = useState(false);

  // Stripe returns to /profile?billing=success|cancelled; surface that outcome once.
  useEffect(() => {
    const outcome = new URLSearchParams(window.location.search).get("billing");
    if (outcome === "success") setBillingNotice(t("profile.billingSuccess"));
    else if (outcome === "cancelled") setBillingNotice(t("profile.billingCancelled"));
  }, [t]);

  async function upgradeToPro() {
    setBillingBusy(true);
    setBillingNotice(null);
    try {
      const { url } = await createCheckout();
      window.location.assign(url);
    } catch {
      setBillingNotice(t("profile.checkoutError"));
      setBillingBusy(false);
    }
  }

  async function exportMyData() {
    setAccountBusy("export");
    setAccountError(null);
    setAccountNotice(null);
    try {
      const data = await apiClient<unknown>("/me/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "ai-fittrack-export.json";
      anchor.click();
      URL.revokeObjectURL(url);
      setAccountNotice(t("profile.exportDone"));
    } catch {
      setAccountError(t("profile.exportError"));
    } finally {
      setAccountBusy(null);
    }
  }

  const [deletePassword, setDeletePassword] = useState("");
  async function exportMetricsCsv() {
    setAccountBusy("csv");
    setAccountError(null);
    setAccountNotice(null);
    try {
      const blob = await apiClientBlob("/me/export/metrics.csv");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "fittrack-metrics.csv";
      anchor.click();
      URL.revokeObjectURL(url);
      setAccountNotice(t("profile.csvDone"));
    } catch {
      setAccountError(t("profile.csvError"));
    } finally {
      setAccountBusy(null);
    }
  }

  async function deleteMyAccount() {
    setAccountBusy("delete");
    setAccountError(null);
    setAccountNotice(null);
    try {
      await apiClient("/me", { method: "DELETE", ...json({ password: deletePassword || undefined }) });
      if (onAccountDeleted) await onAccountDeleted();
      else window.location.assign("/");
    } catch {
      setAccountError(t("profile.accountDeleteError"));
      setAccountBusy(null);
      setShowDeleteConfirm(false);
    }
  }

  async function resendVerificationEmail() {
    setAccountBusy("verify");
    setAccountError(null);
    setAccountNotice(null);
    try {
      await resendVerification();
      setAccountNotice(t("profile.verifySent"));
    } catch {
      setAccountError(t("profile.verifyError"));
    } finally {
      setAccountBusy(null);
    }
  }

  // Security: password change, two-factor authentication, and active sessions.
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [securityNotice, setSecurityNotice] = useState<string | null>(null);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [securityBusy, setSecurityBusy] = useState<string | null>(null);
  const [totpEnabledOverride, setTotpEnabledOverride] = useState<boolean | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpUrl, setTotpUrl] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [sessions, setSessions] = useState<AuthSessionInfo[]>([]);
  const [biometricOn, setBiometricOn] = useState(() => isBiometricLockEnabled());
  const [calendarBusy, setCalendarBusy] = useState<"create" | "revoke" | null>(null);
  const [calendarNotice, setCalendarNotice] = useState<string | null>(null);
  const totpEnabled = totpEnabledOverride ?? authUser?.totpEnabled ?? false;

  async function toggleBiometricLock(next: boolean) {
    if (next && !(await biometricAvailable())) {
      setSecurityError(t("biometric.lockFailed"));
      return;
    }
    setBiometricLockEnabled(next);
    setBiometricOn(next);
  }

  function downloadDiagnostics() {
    const blob = new Blob([diagnosticsExport()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "fittrack-diagnostics.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copyCalendarFeed() {
    setCalendarBusy("create");
    setCalendarNotice(null);
    try {
      const result = await createCalendarToken();
      await navigator.clipboard.writeText(result.feedUrl);
      setCalendarNotice(t("calendarFeed.copied"));
    } catch {
      setCalendarNotice(t("calendarFeed.failed"));
    } finally {
      setCalendarBusy(null);
    }
  }

  async function revokeCalendarFeed() {
    setCalendarBusy("revoke");
    setCalendarNotice(null);
    try {
      await revokeCalendarToken();
      setCalendarNotice(t("calendarFeed.revoked"));
    } catch {
      setCalendarNotice(t("calendarFeed.failed"));
    } finally {
      setCalendarBusy(null);
    }
  }

  const [sessionsLoaded, setSessionsLoaded] = useState(false);
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);
  async function loadSessions() {
    try {
      const rows = await listSessions();
      setSessions(Array.isArray(rows) ? rows : []);
    } catch {
      setSessions([]);
    }
    setSessionsLoaded(true);
  }

  async function submitChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setSecurityError(null);
    setSecurityNotice(null);
    if (newPassword.length < 8) {
      setSecurityError(t("profile.passwordTooShort"));
      return;
    }
    if (newPassword !== confirmPassword) {
      setSecurityError(t("profile.passwordsMismatch"));
      return;
    }
    setSecurityBusy("password");
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSecurityNotice(t("profile.passwordChanged"));
    } catch (err) {
      setSecurityError(authError(err));
    } finally {
      setSecurityBusy(null);
    }
  }

  async function startTotpSetup() {
    setSecurityBusy("totp-setup");
    setSecurityError(null);
    setSecurityNotice(null);
    try {
      const setup = await setupTotp();
      setTotpSecret(setup.secret);
      setTotpUrl(setup.otpauthUrl);
    } catch {
      setSecurityError(t("profile.totpStartError"));
    } finally {
      setSecurityBusy(null);
    }
  }

  async function confirmTotpSetup() {
    setSecurityBusy("totp-confirm");
    setSecurityError(null);
    try {
      await confirmTotp(totpCode.trim());
      setTotpEnabledOverride(true);
      setTotpSecret(null);
      setTotpUrl(null);
      setTotpCode("");
      setSecurityNotice(t("profile.totpOn"));
    } catch {
      setSecurityError(t("profile.totpCodeWrong"));
    } finally {
      setSecurityBusy(null);
    }
  }

  async function disableTotpSubmit() {
    setSecurityBusy("totp-disable");
    setSecurityError(null);
    setSecurityNotice(null);
    try {
      await disableTotp(disablePassword, disableCode.trim());
      setTotpEnabledOverride(false);
      setDisablePassword("");
      setDisableCode("");
      setSecurityNotice(t("profile.totpOff"));
    } catch (err) {
      // Branch on the SERVER message, not the mapped one: after the authError fix, a wrong
      // current password also maps to a "not correct" sentence and must not be misread as a
      // bad authentication code.
      const raw = (err as Error)?.message?.toLowerCase() ?? "";
      setSecurityError(raw.includes("authentication code")
        ? t("profile.totpCodeWrong")
        : authError(err));
    } finally {
      setSecurityBusy(null);
    }
  }

  async function revokeOneSession(familyId: string, isCurrent: boolean) {
    setSecurityBusy(`revoke-${familyId}`);
    setSecurityError(null);
    try {
      await revokeSession(familyId);
      if (isCurrent) {
        await signOut?.();
        return;
      }
      setSessions((rows) => rows.filter((r) => r.familyId !== familyId));
      setSecurityNotice(t("profile.sessionRevoked"));
    } catch {
      setSecurityError(t("profile.sessionRevokeError"));
    } finally {
      setSecurityBusy(null);
    }
  }

  async function signOutEverywhereSubmit() {
    setSecurityBusy("signout-all");
    setSecurityError(null);
    try {
      await signOutEverywhere?.();
    } catch {
      setSecurityError(t("profile.sessionRevokeError"));
    } finally {
      setSecurityBusy(null);
      setConfirmSignOutAll(false);
    }
  }

  const [coachError, setCoachError] = useState<string | null>(null);
  /** Phase 20: a failed coach-message read, reported beside the messages rather than beside devices. */
  const [coachReadError, setCoachReadError] = useState<string | null>(null);

  const [form, setForm] = useState<ProfileForm>(() => profileToForm(profile));
  /** True once the user edits a field, so a background refresh cannot discard their typing. */
  const dirty = useRef(false);
  /** The profile the form was last seeded from, so an unrelated parent render is not a refresh. */
  const seededFrom = useRef(profile);

  // Re-seed only when a genuinely different profile arrives. While the user has unsaved edits the
  // form is left alone; a save clears the flag first, so the post-save refresh does take effect.
  useEffect(() => {
    if (dirty.current || seededFrom.current === profile) return;
    seededFrom.current = profile;
    setForm(profileToForm(profile));
  }, [profile]);

  /** Applies one field edit and marks the form dirty. */
  const edit = useCallback(<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => {
    dirty.current = true;
    setSaved(false);
    setSaveError(null);
    setForm((current) => ({ ...current, [key]: value }));
  }, []);

  async function saveProfile() {
    // Client-side bounds mirror the server's own BOUNDS table in OwnedResourceService, so an
    // obviously invalid value is named here instead of costing a round trip. The server stays the
    // authority: anything this check does not know about still comes back as a 400 below.
    const invalid = validateForm(form, t);
    if (invalid) {
      setSaveError(invalid);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const payload = formToPayload(form);
      // A missing profile row is created rather than refused. Registration and the backfill
      // migration both create one, but an account can still be observed without a row (an older
      // build, or a DELETE through the generic API), and refusing to save left the screen
      // permanently broken with a message that promised a retry that could never succeed.
      // POST /fitness-profile is the singleton create: it is scoped to the caller and merges with
      // any row that already exists, so it cannot touch another account or duplicate the row.
      //
      // The adapter reports failure through `error`; the catch is the safety net for anything else,
      // so the button can never be left stuck on "Saving…" either way.
      const { error } = profile
        ? await apiData.from("fitness_profile").update(payload).eq("id", profile.id)
        : await apiData.from("fitness_profile").insert(payload).select().maybeSingle();
      if (error) {
        // The server's message is written for clients (GlobalExceptionHandler's contract is a safe
        // human-readable message plus a stable code), and it is the only text that can say which
        // field was rejected. A message-less failure still gets the generic sentence.
        setSaveError(error.message?.trim() || t("profile.saveFailed"));
        return;
      }
      dirty.current = false;
      setSaved(true);
      onRefresh();
      setTimeout(() => setSaved(false), 2500);
    } catch {
      setSaveError(t("profile.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  /**
   * Marks a coach message read.
   *
   * Phase 20: this used to share one `deviceError` slot with the health device cards, which meant a
   * failure to mark a message read could be reported under a heading about connected devices. The
   * two concerns now have separate state, and the health actions live in HealthIntegrationsPanel.
   */
  async function markRead(n: CoachNotification) {
    if (n.is_read) return;
    setCoachReadError(null);
    const { error } = await apiData.from("coach_notifications").update({ is_read: true }).eq("id", n.id);
    if (error) {
      setCoachReadError(t("profile.coachReadError"));
      return;
    }
    onRefresh();
  }

  const unread = notifications.filter((n) => !n.is_read).length;

  // Read the current push state on mount. This only inspects: it never prompts, because a permission
  // prompt raised without the user asking is treated as untrustworthy and usually just gets blocked.
  useEffect(() => {
    let active = true;
    pushSupport()
      .then((state) => { if (active) setPushState(state); })
      .catch(() => { if (active) setPushState("unsupported"); });
    return () => { active = false; };
  }, []);

  /** The only place permission is ever requested, and only because the user pressed the button. */
  async function togglePush() {
    setPushBusy(true);
    setPushNotice(null);
    try {
      // Phase 18: both flows return a result object rather than a bare state, so a rejected request
      // is reported as rejected instead of being written into the UI as if it had worked.
      const outcome = pushState === "subscribed" ? await disablePush() : await enablePush();
      setPushNotice(outcome.message);
      // Re-read rather than assume: success is only believed once the server and browser confirm it.
      setPushState(await pushSupport());
    } catch {
      setPushNotice(t("profile.pushUnreachable"));
    } finally {
      setPushBusy(false);
    }
  }

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <SectionHeader title={t("profile.title")} subtitle={t("profile.subtitle")} />

      {/* Goals */}
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 18 }}>
          <Target size={18} color="var(--accent)" />
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("profile.goalsCard")}</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="profile-display_name">{t("profile.nameLabel")}</label>
              <input id="profile-display_name" className="form-input" value={form.display_name} onChange={(e) => edit("display_name", e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="profile-goal">{t("profile.primaryGoal")}</label>
              <select id="profile-goal" className="form-select" value={form.goal} onChange={(e) => edit("goal", e.target.value)}>
                {GOALS.map((g) => (
                  <option key={g} value={g}>
                    {t(({ "Lose fat": "profile.goalLoseFat", "Build strength": "profile.goalBuildStrength", "Improve endurance": "profile.goalImproveEndurance", "Stay active": "profile.goalStayActive", "Improve mobility": "profile.goalImproveMobility", "General health": "profile.goalGeneralHealth" })[g] as TranslationKey | undefined ?? (g as TranslationKey), {})}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="profile-fitness_level">{t("profile.fitnessLevel")}</label>
              <select id="profile-fitness_level" className="form-select" value={form.fitness_level} onChange={(e) => edit("fitness_level", e.target.value)}>
                {FITNESS_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {t(({ Beginner: "profile.levelBeginner", Intermediate: "profile.levelIntermediate", Advanced: "profile.levelAdvanced" })[l] as TranslationKey | undefined ?? (l as TranslationKey), {})}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="profile-equipment">{t("profile.equipment")}</label>
              <select id="profile-equipment" className="form-select" value={form.equipment} onChange={(e) => edit("equipment", e.target.value)}>
                {EQUIPMENT_OPTIONS.map((l) => (
                  <option key={l} value={l}>
                    {t(({ "Full gym": "profile.equipFullGym", "Home gym": "profile.equipHomeGym", "Dumbbells only": "profile.equipDumbbells", "Bodyweight only": "profile.equipBodyweight", "Outdoor only": "profile.equipOutdoor" })[l] as TranslationKey | undefined ?? (l as TranslationKey), {})}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="profile-limitations">{t("profile.limitations")}</label>
            <input id="profile-limitations" className="form-input" placeholder={t("profile.limitationsPlaceholder")} value={form.limitations} onChange={(e) => edit("limitations", e.target.value)} />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="profile-activity_target">{t("profile.workoutsPerWeek")}</label>
              <input id="profile-activity_target" className="form-input" type="number" min={1} max={14} value={form.activity_target} onChange={(e) => edit("activity_target", Number(e.target.value))} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="profile-weekly_minutes">{t("profile.trainingMinutes")}</label>
              <input id="profile-weekly_minutes" className="form-input" type="number" min={30} value={form.weekly_minutes} onChange={(e) => edit("weekly_minutes", Number(e.target.value))} />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="profile-sleep_target_hours">{t("profile.sleepTarget")}</label>
              <input id="profile-sleep_target_hours" className="form-input" type="number" step="0.5" value={form.sleep_target_hours} onChange={(e) => edit("sleep_target_hours", Number(e.target.value))} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="profile-step_target">{t("profile.stepTarget")}</label>
              <input id="profile-step_target" className="form-input" type="number" step="500" value={form.step_target} onChange={(e) => edit("step_target", Number(e.target.value))} />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="profile-calorie_target">{t("profile.calorieTarget")}</label>
              <input id="profile-calorie_target" className="form-input" type="number" step="50" value={form.calorie_target} onChange={(e) => edit("calorie_target", Number(e.target.value))} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="profile-protein_target_g">{t("profile.proteinTarget")}</label>
              <input id="profile-protein_target_g" className="form-input" type="number" step="5" value={form.protein_target_g} onChange={(e) => edit("protein_target_g", Number(e.target.value))} />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="profile-water_target_oz">{t("profile.waterTarget")}</label>
              <input id="profile-water_target_oz" className="form-input" type="number" step="5" value={form.water_target_oz} onChange={(e) => edit("water_target_oz", Number(e.target.value))} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="profile-target_weight_lb">{t("profile.targetWeight", { unit: weightUnit(normalizeUnits(form.units)) })}</label>
              <input id="profile-target_weight_lb" className="form-input" type="number" step="1"
                value={toDisplayWeight(form.target_weight_lb, normalizeUnits(form.units))}
                onChange={(e) => edit("target_weight_lb", fromDisplayWeight(Number(e.target.value), normalizeUnits(form.units)))} />
            </div>
          </div>

          <div className="form-row">
            <div className="form-group">
              <label className="form-label" htmlFor="profile-units">{t("profile.unitsLabel")}</label>
              <select id="profile-units" className="form-select" value={normalizeUnits(form.units)} onChange={(e) => edit("units", e.target.value)}>
                <option value="imperial">{t("profile.imperial")}</option>
                <option value="metric">{t("profile.metric")}</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="profile-leaderboard">{t("profile.leaderboardLabel")}</label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-secondary)" }}>
                <input
                  id="profile-leaderboard"
                  type="checkbox"
                  checked={form.leaderboard_opt_in}
                  onChange={(e) => edit("leaderboard_opt_in", e.target.checked)}
                />
                {t("profile.leaderboardOptIn")}
              </label>
            </div>
          </div>

          {saveError && (
            <div role="alert" style={{ background: "color-mix(in srgb, var(--danger) 12%, transparent)", border: "1px solid color-mix(in srgb, var(--danger) 30%, transparent)", color: "var(--danger-strong)", padding: "10px 14px", borderRadius: 10, fontSize: 13 }}>
              {saveError}
            </div>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button className="btn" onClick={saveProfile} disabled={saving}>
              <Save size={16} /> {saving ? t("common.saving") : t("nutrition.saveChanges")}
            </button>
            {saved && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--success)", fontSize: 13, fontWeight: 600 }}>
                <CheckCircle2 size={15} /> {t("profile.saved")}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Reminder notifications: a summary plus a route to the full settings centre. Permission is
          requested only when a button is pressed: a prompt the user did not ask for is the fastest
          way to have notifications blocked permanently. The detailed view owns the diagnosis, so
          this card deliberately does not restate server or permission state and the two screens
          cannot disagree about what is wrong. */}
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <Bell size={18} color="var(--success)" />
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("profile.remindersCard")}</span>
        </div>
        <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 14px", lineHeight: 1.55 }}>
          {pushState === "unsupported" ? t("notifSettings.blockedUnsupported")
            : pushState === "insecure" ? t("profile.pushExplainInsecure")
            : pushState === "disabled" ? t("profile.pushExplainDisabled")
            : pushState === "denied" ? t("profile.pushExplainDenied")
            : pushState === "subscribed" ? t("profile.pushExplainSubscribed")
            : t("profile.pushExplainDefault")}
        </p>
        {pushNotice && (
          <p role="status" style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 12px" }}>
            {pushNotice}
          </p>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {pushState !== "unsupported" && pushState !== "insecure" && pushState !== "disabled" && (
            <button
              className="btn btn-secondary"
              onClick={togglePush}
              disabled={pushBusy}
              style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
            >
              <Bell size={15} />
              {pushState === "subscribed" ? t("profile.pushOff") : t("profile.pushEnable")}
            </button>
          )}
          {onOpenNotificationSettings && (
            <button
              className="btn btn-secondary"
              onClick={onOpenNotificationSettings}
              style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
            >
              <Settings size={15} />
              {t("profile.notifSettingsBtn")}
            </button>
          )}
        </div>
      </div>


      {/* Phase 20: the health integrations surface replaces the two cards that used to sit here.

          The old "Connected devices" card listed devices and offered sync and disconnect, and the old
          "Automatic device sync" card listed providers from a hardcoded array in healthProviders.ts.
          Both are now served by GET /api/v1/health/integrations and merged into one panel, because a
          provider and the connections to it are one fact about the user rather than two separate lists
          a client has to correlate - and a client-side correlation is exactly where a provider the
          server would reject could slip through.

          The two actions stay on the same endpoints as before - POST /health/devices,
          POST /health/devices/{id}/sync and DELETE /health/devices/{id} - so no route, no validation
          rule and no ownership check changed. The panel re-reads from the server after each action
          rather than optimistically editing a local list. */}
      <HealthIntegrationsPanel onRefresh={onRefresh} />

      {/* Coaching */}
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <Bell size={18} color="var(--amber)" />
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("profile.coachMessages")}</span>
          {unread > 0 && (
            <span className="badge" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)", color: "var(--accent)" }}>{t("profile.newBadge", { count: unread })}</span>
          )}
        </div>
        <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 18px", lineHeight: 1.55 }}>
          {t("profile.coachMessagesIntro")}
        </p>
        {coachReadError && (
          <div className="form-error" role="alert" style={{ marginBottom: 16 }}>
            <AlertTriangle size={16} />
            <span>{coachReadError}</span>
          </div>
        )}

        {coachError && (
          <div className="form-error" role="alert" style={{ marginBottom: 16 }}>
            <AlertTriangle size={16} />
            <span>{coachError}</span>
          </div>
        )}

        {notifications.length === 0 ? (
          <EmptyState
            icon={<Bell size={28} color="var(--text-faint)" />}
            title={t("profile.noCoachMessagesTitle")}
            message={t("profile.noCoachMessagesMsg")}
          />
        ) : (
          <div className="flex-col" style={{ gap: 10 }}>
            {notifications.map((n) => (
              <button
                key={n.id}
                onClick={() => markRead(n)}
                style={{
                  display: "flex",
                  gap: 14,
                  textAlign: "left",
                  width: "100%",
                  padding: 16,
                  borderRadius: 14,
                  background: n.is_read ? "var(--surface)" : "color-mix(in srgb, var(--accent) 7%, transparent)",
                  border: `1px solid ${n.is_read ? "var(--border)" : "color-mix(in srgb, var(--accent) 25%, transparent)"}`,
                  cursor: n.is_read ? "default" : "pointer",
                  transition: "all 0.2s ease",
                }}
              >
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: "color-mix(in srgb, var(--text-muted) 10%, transparent)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  {kindIcon[n.kind as keyof typeof kindIcon] ?? kindIcon.info}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 4 }}>{n.title}</div>
                  <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.55 }}>{n.message}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Account: email verification, data export, and account deletion */}
      <div className="card">
        <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", marginBottom: 12 }}>{t("profile.accountCard")}</div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
          {avatarUrl ? (
            <img src={avatarUrl} alt={t("profile.yourAvatarAlt")} style={{ width: 56, height: 56, borderRadius: "50%", objectFit: "cover" }} />
          ) : (
            <div style={{ width: 56, height: 56, borderRadius: "50%", background: "var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontWeight: 700 }}>
              {(authUser?.email?.[0] ?? "?").toUpperCase()}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer" }}>
              {accountBusy === "avatar" ? t("profile.uploading") : t("profile.uploadAvatar")}
              <input
                type="file"
                accept="image/*"
                aria-label={t("profile.uploadAvatar")}
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void uploadAvatar(file);
                  e.target.value = "";
                }}
              />
            </label>
            {avatarUrl && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void removeAvatar()} disabled={accountBusy !== null}>
                {t("profile.removeAvatar")}
              </button>
            )}
          </div>
        </div>

        {authUser && authUser.emailVerified === false && (
          <div className="info-note" role="status" style={{ marginBottom: 12 }}>
            <span>{t("profile.emailNotVerified")} </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void resendVerificationEmail()}
              disabled={accountBusy !== null}
            >
              {accountBusy === "verify" ? t("profile.sending") : t("profile.resendVerification")}
            </button>
          </div>
        )}

        {accountNotice && <div className="info-note" role="status">{accountNotice}</div>}
        {accountError && (
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{accountError}</span>
          </div>
        )}

        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
          {t("profile.accountIntro")}
        </p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
          <button className="btn btn-secondary btn-sm" onClick={() => void exportMyData()} disabled={accountBusy !== null}>
            {accountBusy === "export" ? t("profile.preparing") : t("profile.exportData")}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => void exportMetricsCsv()} disabled={accountBusy !== null}>
            {accountBusy === "csv" ? t("profile.preparing") : t("profile.exportCsv")}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={downloadDiagnostics}>
            {t("profile.diagnosticsDownload")}
          </button>
          {!showDeleteConfirm && (
            <button className="btn btn-secondary btn-sm" onClick={() => setShowDeleteConfirm(true)} disabled={accountBusy !== null}>
              {t("profile.deleteAccount")}
            </button>
          )}
        </div>

        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 6 }}>{t("calendarFeed.title")}</div>
          <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>{t("calendarFeed.hint")}</p>
          {calendarNotice && <p className="stat-meta" role="status" style={{ margin: "6px 0 0" }}>{calendarNotice}</p>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
            <button className="btn btn-secondary btn-sm" onClick={() => void copyCalendarFeed()} disabled={calendarBusy !== null}>
              {calendarBusy === "create" ? t("profile.preparing") : t("calendarFeed.copy")}
            </button>
            <button className="btn btn-secondary btn-sm" onClick={() => void revokeCalendarFeed()} disabled={calendarBusy !== null}>
              {calendarBusy === "revoke" ? t("profile.preparing") : t("calendarFeed.revoke")}
            </button>
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer" }}>
            {accountBusy === "import" ? t("profile.importing") : t("profile.importCsv")}
            <input
              type="file"
              accept=".csv,text/csv"
              aria-label={t("profile.importCsv")}
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void importMetricsCsv(file);
                e.target.value = "";
              }}
            />
          </label>
          <p style={{ fontSize: 12, color: "var(--text-faint)", marginTop: 6 }}>
            {t("profile.importColumns")}
          </p>
          <label className="btn btn-secondary btn-sm" style={{ cursor: "pointer", marginTop: 10 }}>
            {accountBusy === "import" ? t("profile.importing") : t("profile.importAppleHealth")}
            <input
              type="file"
              accept=".xml,text/xml"
              aria-label={t("profile.importAppleHealth")}
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void importAppleHealth(file);
                e.target.value = "";
              }}
            />
          </label>
          <p style={{ fontSize: 12, color: "var(--text-faint)", marginTop: 6 }}>
            {t("profile.appleHealthHint")}
          </p>
        </div>

        {showDeleteConfirm && (
          <div className="form-error" role="alert" style={{ marginTop: 12 }}>
            <AlertTriangle size={16} />
            <span style={{ flex: 1 }}>
              {t("profile.deleteConfirmText")}
            </span>
            {authUser?.authProvider !== "google" && (
              <input
                type="password"
                className="form-input"
                aria-label={t("profile.currentPasswordPh")}
                placeholder={t("profile.currentPasswordPh")}
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                style={{ maxWidth: 180 }}
              />
            )}
            <button className="btn btn-secondary btn-sm" onClick={() => setShowDeleteConfirm(false)} disabled={accountBusy !== null}>
              {t("common.cancel")}
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => void deleteMyAccount()}
              disabled={accountBusy !== null}
              style={{ color: "var(--danger-strong)", borderColor: "var(--danger-strong)" }}
            >
              {accountBusy === "delete" ? t("profile.deleting") : t("profile.deleteMyAccount")}
            </button>
          </div>
        )}
      </div>

      {/* Security: password change, two-factor authentication, active sessions */}
      <div className="card">
        <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", marginBottom: 12 }}>{t("profile.securityCard")}</div>
        {securityNotice && <div className="info-note" role="status">{securityNotice}</div>}
        {securityError && (
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{securityError}</span>
          </div>
        )}

        <form onSubmit={(e) => void submitChangePassword(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="form-group">
            <label className="form-label" htmlFor="current-password">{t("profile.currentPasswordLabel")}</label>
            <input id="current-password" className="form-input" type="password" autoComplete="current-password"
              value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="new-password">{t("profile.newPasswordLabel")}</label>
            <input id="new-password" className="form-input" type="password" autoComplete="new-password"
              placeholder={t("profile.newPasswordPlaceholder")}
              value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor="confirm-new-password">{t("profile.confirmNewPassword")}</label>
            <input id="confirm-new-password" className="form-input" type="password" autoComplete="new-password"
              value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
          </div>
          <div>
            <button className="btn btn-secondary btn-sm" type="submit" disabled={securityBusy !== null}>
              {securityBusy === "password" ? t("profile.changingPassword") : t("profile.changePassword")}
            </button>
          </div>
        </form>

        <div style={{ borderTop: "1px solid color-mix(in srgb, var(--text-muted) 15%, transparent)", marginTop: 16, paddingTop: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 6 }}>{t("profile.totpTitle")}</div>
          <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
            {totpEnabled ? t("profile.totpOnText") : t("profile.totpOffText")}
          </p>
          {!totpEnabled && !totpSecret && (
            <button className="btn btn-secondary btn-sm" onClick={() => void startTotpSetup()} disabled={securityBusy !== null} style={{ marginTop: 8 }}>
              {securityBusy === "totp-setup" ? t("profile.preparing") : t("profile.totpSetup")}
            </button>
          )}
          {totpSecret && (
            <div style={{ marginTop: 10 }}>
              <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
                {t("profile.totpEnterKey")}
              </p>
              <p style={{ fontFamily: "monospace", fontSize: 13, color: "var(--text-primary)", wordBreak: "break-all" }}>{totpSecret}</p>
              <p style={{ fontFamily: "monospace", fontSize: 11, color: "var(--text-faint)", wordBreak: "break-all" }}>{totpUrl}</p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                <input className="form-input" style={{ maxWidth: 180 }} aria-label={t("profile.authCodeAria")}
                  inputMode="numeric" placeholder="123456" value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)} />
                <button className="btn btn-secondary btn-sm" onClick={() => void confirmTotpSetup()} disabled={securityBusy !== null}>
                  {securityBusy === "totp-confirm" ? t("profile.confirming") : t("profile.confirmTurnOn")}
                </button>
              </div>
            </div>
          )}
          {totpEnabled && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              <input className="form-input" style={{ maxWidth: 180 }} type="password" aria-label={t("profile.disablePasswordAria")}
                placeholder={t("profile.disablePasswordPh")} value={disablePassword} onChange={(e) => setDisablePassword(e.target.value)} />
              <input className="form-input" style={{ maxWidth: 150 }} aria-label={t("profile.disableCodeAria")}
                inputMode="numeric" placeholder={t("profile.disableCodePh")} value={disableCode} onChange={(e) => setDisableCode(e.target.value)} />
              <button className="btn btn-secondary btn-sm" onClick={() => void disableTotpSubmit()} disabled={securityBusy !== null}>
                {securityBusy === "totp-disable" ? t("profile.turningOff") : t("profile.turnOffTotp")}
              </button>
            </div>
          )}
        </div>

        {isRunningInNativeShell() && (
          <div style={{ borderTop: "1px solid color-mix(in srgb, var(--text-muted) 15%, transparent)", marginTop: 16, paddingTop: 16 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 6 }}>{t("profile.biometricLock")}</div>
            <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
              {t("profile.biometricLockHint")}
            </p>
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontSize: 13, color: "var(--text-body)" }}>
              <input
                type="checkbox"
                checked={biometricOn}
                onChange={(e) => void toggleBiometricLock(e.target.checked)}
              />
              {t("profile.biometricLock")}
            </label>
          </div>
        )}

        <div style={{ borderTop: "1px solid color-mix(in srgb, var(--text-muted) 15%, transparent)", marginTop: 16, paddingTop: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 6 }}>{t("profile.sessionsTitle")}</div>
          {!sessionsLoaded ? (
            <button className="btn btn-secondary btn-sm" onClick={() => void loadSessions()}>
              {t("profile.showSessions")}
            </button>
          ) : sessions.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--text-muted)" }}>{t("profile.noSessions")}</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {sessions.map((s) => (
                <div key={s.familyId} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, color: "var(--text-body)" }}>
                    {s.userAgent || t("profile.unknownDevice")}
                    {s.current ? t("profile.thisDeviceSuffix") : ""}
                    {s.lastUsedAt ? t("profile.lastUsed", { when: s.lastUsedAt.slice(0, 16).replace("T", " ") }) : ""}
                  </span>
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => void revokeOneSession(s.familyId, s.current)}
                    disabled={securityBusy !== null}
                  >
                    {s.current ? t("profile.signOutHere") : t("profile.revokeBtn")}
                  </button>
                </div>
              ))}
            </div>
          )}
          <div style={{ marginTop: 14 }}>
            <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>{t("profile.signOutEverywhereBody")}</p>
            {!confirmSignOutAll ? (
              <button className="btn btn-secondary btn-sm" onClick={() => setConfirmSignOutAll(true)} disabled={securityBusy !== null} style={{ marginTop: 8 }}>
                {t("profile.signOutEverywhere")}
              </button>
            ) : (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 8 }} role="alert">
                <button className="btn btn-secondary btn-sm" onClick={() => void signOutEverywhereSubmit()} disabled={securityBusy !== null}>
                  {securityBusy === "signout-all" ? t("profile.signingOutEverywhere") : t("profile.signOutEverywhere")}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={() => setConfirmSignOutAll(false)} disabled={securityBusy !== null}>
                  {t("common.cancel")}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {billing?.enabled && (
        <div className="card">
          <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", marginBottom: 12 }}>{t("profile.subscriptionCard")}</div>
          {billingNotice && <div className="info-note" role="status">{billingNotice}</div>}
          <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
            {billing.plan === "pro"
              ? billing.currentPeriodEnd
                ? t("profile.proActive", { date: billing.currentPeriodEnd.slice(0, 10) })
                : t("profile.proActiveNoDate")
              : t("profile.freePlan")}
          </p>
          {billing.plan !== "pro" && !isRunningInNativeShell() && (
            <button className="btn btn-secondary btn-sm" onClick={() => void upgradeToPro()} disabled={billingBusy} style={{ marginTop: 10 }}>
              {billingBusy ? t("profile.openingCheckout") : t("profile.upgradePro")}
            </button>
          )}
          {billing.plan !== "pro" && isRunningInNativeShell() && (
            <p className="stat-meta" style={{ marginTop: 10 }}>{t("profile.proManagedOnWeb")}</p>
          )}
        </div>
      )}

      {/* Privacy */}
      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <ShieldCheck size={18} color="var(--success)" />
          <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)" }}>{t("profile.privacyCard")}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <PrivacyRow
            icon={<UserCog size={16} color="var(--accent)" />}
            title={t("profile.priv1Title")}
            detail={t("profile.priv1Detail")}
          />
          <PrivacyRow
            icon={<ShieldCheck size={16} color="var(--success)" />}
            title={t("profile.priv2Title")}
            detail={t("profile.priv2Detail")}
          />
          <PrivacyRow
            icon={<Info size={16} color="var(--text-muted)" />}
            title={t("profile.priv3Title")}
            detail={t("profile.priv3Detail")}
          />
          <PrivacyRow
            icon={<Info size={16} color="var(--accent)" />}
            title={t("profile.priv4Title")}
            detail={t("profile.priv4Detail")}
          />
        </div>
      </div>
    </div>
  );
}

function PrivacyRow({ icon, title, detail }: { icon: React.ReactNode; title: string; detail: string }) {
  return (
    <div style={{ display: "flex", gap: 12 }}>
      <div
        style={{
          width: 32,
          height: 32,
          borderRadius: 9,
          background: "color-mix(in srgb, var(--text-muted) 10%, transparent)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        {icon}
      </div>
      <div>
        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 2 }}>{title}</div>
        <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.5 }}>{detail}</p>
      </div>
    </div>
  );
}

