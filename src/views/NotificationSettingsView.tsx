import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, Check, Info, ShieldAlert, Smartphone } from "lucide-react";

import { SectionHeader } from "../components/ui";
import {
  disablePush,
  enablePush,
  readPushSnapshot,
  PUSH_DISABLED_MESSAGE,
  type DisableResult,
  type EnableResult,
  type PushSnapshot,
} from "../lib/push/pushSubscription";
import { NotificationPreferencesPanel } from "../components/NotificationPreferencesPanel";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type Translate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

/**
 * The notification settings centre.
 *
 * <p>Purely diagnostic plus two actions. It describes the three independent facts a user actually
 * needs - does this browser support notifications, has the browser granted permission, and has this
 * device registered a subscription - and never merges them into a single "on/off" claim the evidence
 * does not support.
 *
 * <p>No push endpoint, hostname, or fragment of one is rendered anywhere on this screen. The endpoint
 * is a per-installation secret the server needs for delivery and a person has no use for it, so
 * devices appear as a plain count with no invented names.
 */

type Props = { onBack?: () => void };

type ViewState =
  | { kind: "loading" }
  | { kind: "ready"; snapshot: PushSnapshot }
  | { kind: "error"; message: string };

/** Plain wording for a permission value, never the raw browser string alone. */
function permissionLabel(permission: PushSnapshot["permission"], t: Translate): string {
  switch (permission) {
    case "granted": return t("notifSettings.permAllowed");
    case "denied": return t("notifSettings.permBlocked");
    case "default": return t("notifSettings.permNotAsked");
    default: return t("notifSettings.permUnavailable");
  }
}

function permissionDetail(permission: PushSnapshot["permission"], t: Translate): string {
  switch (permission) {
    case "granted":
      return t("notifSettings.permDetailGranted");
    case "denied":
      return t("notifSettings.permDetailDenied");
    case "default":
      return t("notifSettings.permDetailDefault");
    default:
      return t("notifSettings.permDetailUnavailable");
  }
}

function otherDeviceLabel(count: number, t: Translate): string {
  if (count === 0) return t("notifSettings.noOtherDevices");
  return count === 1 ? t("notifSettings.oneOtherDevice") : t("notifSettings.otherDevices", { count });
}

/**
 * Whether offering the enable button would be honest.
 *
 * <p>Only offered where the preconditions genuinely hold. In particular never when permission is
 * blocked: a button that cannot succeed is a dead end, and re-prompting a browser that has already
 * refused is treated as untrustworthy.
 */
function canEnable(snapshot: PushSnapshot): boolean {
  if (!snapshot.browserSupported) return false;
  if (!snapshot.secureContext) return false;
  if (!snapshot.serverConfigured) return false;
  if (snapshot.permission !== "granted" && snapshot.permission !== "default") return false;
  return !snapshot.thisDeviceSubscribed;
}

function blockedReason(snapshot: PushSnapshot, t: Translate): string {
  if (!snapshot.browserSupported) return t("notifSettings.blockedUnsupported");
  if (!snapshot.secureContext) return t("notifSettings.blockedInsecure");
  if (snapshot.permission === "denied") return t("notifSettings.blockedDenied");
  if (!snapshot.serverConfigured) return PUSH_DISABLED_MESSAGE;
  return t("notifSettings.blockedAlready");
}

export default function NotificationSettingsView({ onBack }: Props) {
  const { t } = useLocale();
  const [state, setState] = useState<ViewState>({ kind: "loading" });
  const [busy, setBusy] = useState<"enable" | "disable" | null>(null);
  const [result, setResult] = useState<EnableResult | DisableResult | null>(null);

  /**
   * Re-reads the snapshot after any action.
   *
   * <p>Every state change is followed by a fresh read, so the screen only ever shows what the server
   * and the browser currently report. It never assumes an action succeeded because a button was
   * pressed - that is what stops a rejected subscription being shown as enabled.
   */
  const reload = useCallback(async () => {
    try {
      setState({ kind: "ready", snapshot: await readPushSnapshot() });
    } catch {
      setState({ kind: "error", message: t("notifSettings.loadError") });
    }
  }, [t]);

  // Read-only on mount: never prompts, never subscribes.
  useEffect(() => {
    let active = true;
    setState({ kind: "loading" });
    setResult(null);
    readPushSnapshot()
      .then((snapshot) => { if (active) setState({ kind: "ready", snapshot }); })
      .catch(() => { if (active) setState({ kind: "error", message: t("notifSettings.loadError") }); });
    return () => { active = false; };
  }, [t]);

  async function onEnable() {
    setBusy("enable");
    setResult(null);
    try {
      setResult(await enablePush());
    } catch {
      setResult({ ok: false, reason: "network-error", message: t("notifSettings.enableNetworkError") });
    } finally {
      setBusy(null);
      await reload();
    }
  }

  async function onDisable() {
    setBusy("disable");
    setResult(null);
    try {
      setResult(await disablePush());
    } catch {
      setResult({ ok: false, serverRemoved: false, browserCleaned: false,
        message: t("notifSettings.disableNetworkError") });
    } finally {
      setBusy(null);
      await reload();
    }
  }

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <SectionHeader
          title={t("notifSettings.title")}
          subtitle={t("notifSettings.subtitle")}
        />
        {onBack && (
          <button className="btn btn-secondary" onClick={onBack}>{t("notifSettings.backToProfile")}</button>
        )}
      </div>

      {state.kind === "loading" && (
        <p className="stat-meta">{t("notifSettings.loading")}</p>
      )}

      {state.kind === "error" && (
        <div className="form-error" role="alert"><span>{state.message}</span></div>
      )}

      {state.kind === "ready" && <SnapshotBody
        snapshot={state.snapshot}
        busy={busy}
        result={result}
        onEnable={() => void onEnable()}
        onDisable={() => void onDisable()}
      />}
    </div>
  );
}

/**
 * The three fact groups, kept in separate cards on purpose.
 *
 * <p>Grouping them is what stops "the server has push configured" from reading as "this device will
 * get notifications". Each card answers exactly one question.
 */
function SnapshotBody({ snapshot, busy, result, onEnable, onDisable }: {
  snapshot: PushSnapshot;
  busy: "enable" | "disable" | null;
  result: EnableResult | DisableResult | null;
  onEnable: () => void;
  onDisable: () => void;
}) {
  const { t } = useLocale();
  return (
    <>
      {snapshot.error && (
        <div className="form-error" role="status" style={{ marginBottom: 12 }}>
          <span>{snapshot.error}</span>
        </div>
      )}

      {/* Browser support and permission: facts about this browser alone. */}
      <div className="card" style={{ marginBottom: 12 }}>
        <CardTitle icon={<Smartphone size={18} color="var(--success)" />} title={t("notifSettings.browserCard")} />
        <dl style={{ display: "grid", gap: 10, margin: "10px 0 0" }}>
          <Fact
            label={t("notifSettings.browserSupport")}
            value={snapshot.browserSupported ? t("notifSettings.supported") : t("notifSettings.notSupported")}
            good={snapshot.browserSupported}
          />
          {snapshot.browserSupported && !snapshot.secureContext && (
            <Fact
              label={t("notifSettings.secureConnection")}
              value={t("notifSettings.requiredWord")}
              good={false}
              detail={t("notifSettings.secureDetail")}
            />
          )}
          <Fact
            label={t("notifSettings.permissionLabel")}
            value={permissionLabel(snapshot.permission, t)}
            good={snapshot.permission === "granted"}
            detail={permissionDetail(snapshot.permission, t)}
          />
        </dl>
      </div>

      {/* Server configuration: a fact about the deployment, kept apart from any device. */}
      <div className="card" style={{ marginBottom: 12 }}>
        <CardTitle
          icon={<Info size={18} color={snapshot.serverConfigured ? "var(--success)" : "var(--text-muted)"} />}
          title={t("notifSettings.pushCard")}
        />
        <dl style={{ display: "grid", gap: 10, margin: "10px 0 0" }}>
          <Fact
            label={t("notifSettings.serverConfig")}
            value={snapshot.serverConfigured ? t("notifSettings.configured") : t("notifSettings.notConfigured")}
            good={snapshot.serverConfigured}
            detail={snapshot.serverConfigured
              ? t("notifSettings.serverOnDetail")
              : t("notifSettings.serverOffDetail")}
          />
        </dl>
      </div>

      {/* This device, plus a count of the user's other registrations. No names, no endpoints. */}
      <div className="card" style={{ marginBottom: 12 }}>
        <CardTitle
          icon={<Bell size={18} color={snapshot.thisDeviceSubscribed ? "var(--success)" : "var(--text-muted)"} />}
          title={t("notifSettings.deviceCard")}
        />
        <dl style={{ display: "grid", gap: 10, margin: "10px 0 0" }}>
          <Fact
            label={t("notifSettings.thisDevice")}
            value={snapshot.thisDeviceSubscribed ? t("notifSettings.subscribed") : t("notifSettings.notSubscribed")}
            good={snapshot.thisDeviceSubscribed}
          />
          <Fact
            label={t("notifSettings.otherDevicesLabel")}
            value={otherDeviceLabel(snapshot.otherDeviceCount, t)}
            good={undefined}
            detail={t("notifSettings.otherDevicesDetail")}
          />
        </dl>
      </div>

      {result && (
        <p
          role="status"
          style={{ fontSize: 13, margin: "0 0 12px", color: result.ok ? "var(--success)" : "var(--danger)" }}
        >
          {result.message}
        </p>
      )}

      {/* Phase 19: the user's own decisions, kept apart from every fact observed above. Turning a
          preference off here never unsubscribes this browser, and never disables a reminder - those
          are separate settings with separate controls, one row lower down. */}
      <NotificationPreferencesPanel />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {canEnable(snapshot) && (
          <button
            className="btn"
            onClick={onEnable}
            disabled={busy !== null}
            style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
          >
            <Bell size={15} />
            {busy === "enable" ? t("notifSettings.enabling") : t("notifSettings.enableDevice")}
          </button>
        )}
        {snapshot.thisDeviceSubscribed && (
          <button
            className="btn btn-secondary"
            onClick={onDisable}
            disabled={busy !== null}
            style={{ display: "inline-flex", alignItems: "center", gap: 8 }}
          >
            <BellOff size={15} />
            {busy === "disable" ? t("notifSettings.turningOff") : t("notifSettings.turnOffDevice")}
          </button>
        )}
        {!canEnable(snapshot) && !snapshot.thisDeviceSubscribed && (
          <p className="stat-meta" style={{ display: "flex", alignItems: "center", gap: 6, margin: 0 }}>
            <ShieldAlert size={14} />
            {blockedReason(snapshot, t)}
          </p>
        )}
      </div>
    </>
  );
}

function CardTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      {icon}
      <h3 style={{ margin: 0, fontSize: 15, color: "var(--text-primary)" }}>{title}</h3>
    </div>
  );
}

function Fact({ label, value, good, detail }: {
  label: string;
  value: string;
  good?: boolean;
  detail?: string;
}) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ color: "var(--text-muted)", fontSize: 13, minWidth: 150 }}>{label}</span>
        <span style={{ color: "var(--text-body)", fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}>
          {good === true && <Check size={13} color="var(--success)" />}
          {good === false && <ShieldAlert size={13} color="var(--danger)" />}
          {value}
        </span>
      </div>
      {detail && (
        <p style={{ color: "var(--text-faint)", fontSize: 12, margin: "4px 0 0 150px", lineHeight: 1.5 }}>{detail}</p>
      )}
    </div>
  );
}
