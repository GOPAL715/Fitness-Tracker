import { useCallback, useEffect, useState } from "react";
import { Check, Moon, Save, ShieldAlert } from "lucide-react";

import {
  getNotificationPreferences,
  getWeeklyDigest,
  saveNotificationPreferences,
  setWeeklyDigest,
  type NotificationPreferences,
} from "../lib/api/notificationPreferencesApi";
import { useLocale } from "../lib/i18n";
import { translate, type TranslationKey } from "../lib/locales/en";

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

/**
 * The user's own notification preferences (Phase 19).
 *
 * <p>Deliberately a separate card from the browser, server and device facts beside it. Those are
 * things the app observed; these are things the user decided, and merging them is exactly the
 * confusion this screen exists to prevent. A user can turn reminders off here while leaving this
 * browser subscribed, and neither setting implies the other.
 *
 * <p>Nothing here touches a push subscription or a reminder. Turning a preference off suppresses
 * future delivery only; it never unsubscribes a device the user may want back, and it never pauses or
 * deletes a reminder they created.
 */

type Status =
  | { kind: "loading" }
  | { kind: "ready"; message: string | null; error: string | null };

/** The state the server reports when a user has never set anything. */
function defaults(): NotificationPreferences {
  return {
    pushEnabled: true,
    reminderNotificationsEnabled: true,
    quietHoursEnabled: false,
    quietHoursStart: "22:00",
    quietHoursEnd: "07:00",
    // Deliberately empty rather than guessed. The server treats a null zone as "quiet hours cannot be
    // active", and a fabricated zone would silently place the window in the wrong hours.
    timezone: null,
  };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Why the current quiet-hours values cannot be saved, if they cannot. */
function validate(form: NotificationPreferences, t: Translate): string | null {
  if (!form.quietHoursEnabled) return null;
  if (!form.timezone) return t("notif.tzRequired");
  if (!HHMM.test(form.quietHoursStart ?? "")) return t("notif.quietStartInvalid");
  if (!HHMM.test(form.quietHoursEnd ?? "")) return t("notif.quietEndInvalid");
  if (form.quietHoursStart === form.quietHoursEnd) {
    return t("notif.quietSame");
  }
  return null;
}

export function NotificationPreferencesPanel() {
  const { t } = useLocale();
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [form, setForm] = useState<NotificationPreferences>(defaults);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [digestEnabled, setDigestEnabled] = useState<boolean | null>(null);
  const [digestBusy, setDigestBusy] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);

  async function onToggleDigest(value: boolean) {
    setDigestBusy(true);
    setDigestError(null);
    try {
      const result = await setWeeklyDigest(value);
      setDigestEnabled(result.enabled);
    } catch {
      setDigestError(t("notif.digestSaveError"));
    } finally {
      setDigestBusy(false);
    }
  }

  const load = useCallback(async () => {
    setStatus({ kind: "loading" });
    try {
      const loaded = await getNotificationPreferences();
      setForm(loaded);
      setDirty(false);
      setStatus({ kind: "ready", message: null, error: null });
      try {
        const digest = await getWeeklyDigest();
        setDigestEnabled(digest.enabled);
      } catch {
        setDigestEnabled(null);
      }
    } catch {
      setStatus({ kind: "ready", message: null,
        error: t("notif.loadPrefsError") });
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  function update<K extends keyof NotificationPreferences>(key: K, value: NotificationPreferences[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setDirty(true);
    setStatus((current) =>
      current.kind === "ready" ? { ...current, message: null, error: null } : current);
  }

  const problem = validate(form, t);

  async function onSave() {
    // Never send a combination the client already knows is invalid, so a rejection always means a
    // server-side disagreement rather than something the form could have caught.
    if (problem) {
      setStatus({ kind: "ready", message: null, error: problem });
      return;
    }
    setSaving(true);
    try {
      // Re-read what was stored rather than assuming the save worked, so the form always shows the
      // server's canonical values, including a normalised timezone id.
      const saved = await saveNotificationPreferences(form);
      setForm(saved);
      setDirty(false);
      setStatus({ kind: "ready", message: t("notif.savedPrefs"), error: null });
    } catch {
      setStatus({ kind: "ready", message: null,
        error: t("notif.savePrefsError") });
    } finally {
      setSaving(false);
    }
  }

  if (status.kind === "loading") {
    return (
      <div className="card" style={{ marginBottom: 12 }}>
        <p className="stat-meta">{t("notif.loadingPrefs")}</p>
      </div>
    );
  }

  return (
    <>
    <div className="card" style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <Moon size={18} color="var(--success)" />
        <h3 style={{ margin: 0, fontSize: 15, color: "var(--text-primary)" }}>{t("notif.title")}</h3>
      </div>
      <p className="stat-meta" style={{ margin: "0 0 12px", lineHeight: 1.55 }}>
        {t("notif.intro")}
      </p>

      <div style={{ display: "grid", gap: 10 }}>
        <Toggle
          label={t("notif.remindersLabel")}
          hint={t("notif.remindersHint")}
          checked={form.reminderNotificationsEnabled}
          disabled={saving}
          onChange={(value) => update("reminderNotificationsEnabled", value)}
        />
        <Toggle
          label={t("notif.pushLabel")}
          hint={t("notif.pushHint")}
          checked={form.pushEnabled}
          disabled={saving}
          onChange={(value) => update("pushEnabled", value)}
        />
        <Toggle
          label={t("notif.quietLabel")}
          hint={t("notif.quietHint")}
          checked={form.quietHoursEnabled}
          disabled={saving}
          onChange={(value) => update("quietHoursEnabled", value)}
        />

        {form.quietHoursEnabled && <QuietHoursFields form={form} saving={saving} update={update} />}
      </div>

      {status.error && (
        <p role="status" style={{ fontSize: 13, color: "var(--danger)", margin: "12px 0 0" }}>{status.error}</p>
      )}
      {status.message && !status.error && (
        <p role="status" style={{ fontSize: 13, color: "var(--success)", margin: "12px 0 0" }}>{status.message}</p>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center" }}>
        <button className="btn" onClick={onSave} disabled={saving || !dirty}>
          <Save size={15} /> {saving ? t("common.saving") : t("notif.savePrefs")}
        </button>
        {problem && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--amber)" }}>
            <ShieldAlert size={14} /> {problem}
          </span>
        )}
        {status.message && !status.error && !problem && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--success)" }}>
            <Check size={14} /> {t("notif.savedWord")}
          </span>
        )}
      </div>
    </div>

    {digestEnabled !== null && (
      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ margin: "0 0 6px", fontSize: 15, color: "var(--text-primary)" }}>{t("notif.digestTitle")}</h3>
        <p className="stat-meta" style={{ margin: "0 0 12px", lineHeight: 1.55 }}>
          {t("notif.digestIntro")}
        </p>
        <Toggle
          label={t("notif.digestLabel")}
          hint={t("notif.digestHint")}
          checked={digestEnabled}
          disabled={digestBusy}
          onChange={(value) => void onToggleDigest(value)}
        />
        {digestError && (
          <p role="status" style={{ fontSize: 13, color: "var(--danger)", margin: "12px 0 0" }}>{digestError}</p>
        )}
      </div>
    )}
    </>
  );
}

function QuietHoursFields({ form, saving, update }: {
  form: NotificationPreferences;
  saving: boolean;
  update: <K extends keyof NotificationPreferences>(key: K, value: NotificationPreferences[K]) => void;
}) {
  const { t } = useLocale();
  return (
    <div style={{ display: "grid", gap: 10, paddingLeft: 12, borderLeft: "2px solid var(--border)" }}>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
        <span style={{ color: "var(--text-muted)" }}>{t("notif.from")}</span>
        <input className="form-input" type="time" disabled={saving}
          value={form.quietHoursStart ?? ""}
          onChange={(e) => update("quietHoursStart", e.target.value)} />
      </label>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
        <span style={{ color: "var(--text-muted)" }}>{t("notif.until")}</span>
        <input className="form-input" type="time" disabled={saving}
          value={form.quietHoursEnd ?? ""}
          onChange={(e) => update("quietHoursEnd", e.target.value)} />
      </label>
      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
        <span style={{ color: "var(--text-muted)" }}>{t("notif.timezone")}</span>
        {/* An explicit field rather than a hidden browser default: the window is a wall-clock range,
            and quietly adopting the browser's zone would move it without telling anyone. */}
        <input className="form-input" type="text" disabled={saving} placeholder="Asia/Kolkata"
          value={form.timezone ?? ""}
          onChange={(e) => update("timezone", e.target.value)} />
      </label>
      {form.quietHoursStart && form.quietHoursEnd && form.quietHoursStart !== form.quietHoursEnd && (
        <p className="stat-meta" style={{ margin: 0 }}>
          {t("notif.quietSummary", { start: form.quietHoursStart, end: form.quietHoursEnd })}
          {form.timezone ? ` (${form.timezone})` : ""}
          {form.quietHoursStart > form.quietHoursEnd ? t("notif.quietSpans") : "."}
        </p>
      )}
    </div>
  );
}

function Toggle({ label, hint, checked, disabled, onChange }: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: disabled ? "default" : "pointer" }}>
      <input type="checkbox" checked={checked} disabled={disabled}
        onChange={(e) => onChange(e.target.checked)} style={{ marginTop: 3 }} />
      <span>
        <span style={{ display: "block", fontSize: 13, color: "var(--text-body)" }}>{label}</span>
        <span style={{ display: "block", fontSize: 12, color: "var(--text-faint)" }}>{hint}</span>
      </span>
    </label>
  );
}
