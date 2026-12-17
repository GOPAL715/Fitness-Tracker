import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Plug, RefreshCw, ShieldCheck, Watch } from "lucide-react";

import { EmptyState, SectionHeader } from "./ui";
import { relativeTime } from "../lib/utils";
import { deleteHealthDevice, healthErrorMessage, syncFailureExplanation, syncHealthDevice } from "../lib/api/healthApi";
import {
  connectHealthProvider,
  disconnectFitbit,
  getHealthIntegrations,
  startFitbitConnect,
  syncFitbit,
  connectionStateLabel,
  type ConnectionState,
  type HealthIntegration,
  type IntegrationConnection,
} from "../lib/api/healthIntegrationsApi";
import { useLocale } from "../lib/i18n";
import { isRunningInNativeShell } from "../lib/nativeShell";
import { getNativeBackgroundSyncStatus, syncHealthConnect, type BackgroundSyncStatus } from "../lib/healthConnect";
import type { TranslationKey } from "../lib/locales";

/**
 * The health integrations surface (Phase 20).
 *
 * <p>Everything rendered here comes from one server response: which providers this build knows, what
 * each would actually require, and what this user has connected. Nothing is hardcoded, so the list a
 * person sees cannot drift from the list the backend will accept.
 *
 * <p>Deliberately not a health dashboard. This is the integration surface only: the five connection
 * states and the three actions that already exist on the server. Reading imported data is a
 * different screen.
 *
 * <p>No credential can appear here. The response carries `credential_model` - the string "none" -
 * and nothing else about any secret, because the server holds none and sends none.
 */

type Status =
  | { kind: "loading" }
  | { kind: "ready"; integrations: HealthIntegration[]; error: string | null }
  | { kind: "error"; message: string };

/** Which provider an action is running for, so only that row shows progress. */
type Busy = { provider: string; action: "connect" | "sync" | "disconnect"; id?: string } | null;

/** The state of one connection, derived from the same stored value the server used. */
function stateOf(connection: IntegrationConnection): ConnectionState {
  switch (connection.sync_status) {
    case "synced":
      return "connected";
    case "syncing":
      return "syncing";
    case "error":
      return "sync_failed";
    // idle means the row exists and has never completed a pass, which is the connecting state.
    default:
      return "connecting";
  }
}

export function HealthIntegrationsPanel({ onRefresh }: { onRefresh?: () => void }) {
  const { t } = useLocale();
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [busy, setBusy] = useState<Busy>(null);
  const [nativeSyncNotice, setNativeSyncNotice] = useState<string | null>(null);
  const [nativeSyncing, setNativeSyncing] = useState(false);
  const [autoSync, setAutoSync] = useState<BackgroundSyncStatus | null>(null);

  // Android shell only: whether the native background worker is armed and when it last uploaded.
  // Re-read after each manual sync, which is also what arms the worker the first time.
  useEffect(() => {
    if (!isRunningInNativeShell()) return;
    let active = true;
    void getNativeBackgroundSyncStatus().then((status) => {
      if (active) setAutoSync(status);
    });
    return () => {
      active = false;
    };
  }, [nativeSyncing]);

  async function runNativeSync() {
    setNativeSyncing(true);
    setNativeSyncNotice(null);
    try {
      const result = await syncHealthConnect();
      setNativeSyncNotice(
        result.unavailable
          ? t("health.nativeSyncUnavailable")
          : result.denied
            ? t("health.nativeSyncDenied")
            : result.sent === 0 && result.deleted === 0
              ? t("health.nativeSyncEmpty")
              : t("health.nativeSyncDone"),
      );
      if (!result.unavailable) onRefresh?.();
    } catch {
      setNativeSyncNotice(t("health.nativeSyncUnavailable"));
    } finally {
      setNativeSyncing(false);
    }
  }

  const load = useCallback(async () => {
    try {
      const response = await getHealthIntegrations();
      setStatus({ kind: "ready", integrations: response.integrations ?? [], error: null });
    } catch {
      setStatus({
        kind: "error",
        message: t("health.loadError"),
      });
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs one action, then re-reads so what is shown is the server's state, never a local guess. */
  const run = useCallback(
    async (provider: string, action: "connect" | "sync" | "disconnect", work: () => Promise<unknown>) => {
      setBusy({ provider, action });
      try {
        await work();
        await load();
        // The rest of the screen still holds the old device list until the app reloads.
        onRefresh?.();
      } catch (error) {
        const message = healthErrorMessage(error, action === "disconnect" ? "disconnect" : "sync");
        setStatus((current) => (current.kind === "ready" ? { ...current, error: message } : current));
      } finally {
        setBusy(null);
      }
    },
    [load, onRefresh]
  );

  if (status.kind === "loading") {
    return (
      <div className="card" data-testid="health-integrations-loading">
        <SectionHeader title={t("health.title")} subtitle={t("health.checking")} />
        <div className="spinner" />
      </div>
    );
  }

  if (status.kind === "error") {
    return (
      <div className="card">
        <SectionHeader title={t("health.title")} />
        <div className="form-error" role="alert" style={{ marginBottom: 16 }}>
          <AlertTriangle size={16} />
          <span>{status.message}</span>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => void load()}>
          <RefreshCw size={14} /> {t("health.tryAgain")}
        </button>
      </div>
    );
  }

  return (
    <div className="card">
      <SectionHeader
        title={t("health.title")}
        subtitle={t("health.subtitle")}
      />
      {isRunningInNativeShell() && (
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", marginBottom: 6 }}>{t("health.nativeSyncTitle")}</div>
          <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>{t("health.nativeSyncBody")}</p>
          {nativeSyncNotice && <p className="stat-meta" role="status" style={{ margin: "6px 0 0" }}>{nativeSyncNotice}</p>}
          <button className="btn btn-secondary btn-sm" onClick={() => void runNativeSync()} disabled={nativeSyncing} style={{ marginTop: 8 }}>
            <RefreshCw size={14} /> {nativeSyncing ? t("health.syncingBtn") : t("health.nativeSyncButton")}
          </button>
          {autoSync && (
            <p className="stat-meta" data-testid="native-auto-sync" style={{ margin: "6px 0 0" }}>
              {autoSync.enabled
                ? autoSync.lastSyncAt > 0
                  ? t("health.autoSyncOn", { when: relativeTime(new Date(autoSync.lastSyncAt).toISOString()) })
                  : t("health.autoSyncOnNever")
                : t("health.autoSyncOff")}
            </p>
          )}
        </div>
      )}
      {status.error && (
        <div className="form-error" role="alert" style={{ marginBottom: 16 }}>
          <AlertTriangle size={16} />
          <span>{status.error}</span>
        </div>
      )}
      <div className="flex-col" style={{ gap: 10 }}>
        {status.integrations.length === 0 ? (
          <EmptyState
            icon={<Watch size={28} color="var(--text-faint)" />}
            title={t("health.emptyTitle")}
            message={t("health.emptyMsg")}
          />
        ) : (
          status.integrations.map((integration) => (
            <IntegrationRow
              key={integration.provider}
              integration={integration}
              busy={busy && busy.provider === integration.provider ? busy : null}
              onConnect={() =>
                void run(integration.provider, "connect", async () => {
                  // Fitbit connects by OAuth redirect, not by registering a device row: the
                  // server mints the authorize URL (with a per-user state token), the browser
                  // leaves for Fitbit, and returns to /health/fitbit/callback afterwards.
                  if (integration.provider === "fitbit") {
                    const redirectUri = `${window.location.origin}/health/fitbit/callback`;
                    const { url } = await startFitbitConnect(redirectUri);
                    window.location.assign(url);
                    return;
                  }
                  await connectHealthProvider({
                    provider: integration.provider,
                    device_name: integration.label,
                    // Stable identity for the panel-registered Health Connect row: without
                    // an external id the server upsert cannot match (its unique index is
                    // partial on non-null external ids) and every Connect tap inserted a
                    // duplicate placeholder row (physical-smoke finding).
                    ...(integration.provider === "health-connect"
                      ? { external_device_id: "health-connect-panel" }
                      : {}),
                  });
                })
              }
              onSync={(connection) =>
                void run(integration.provider, "sync", () =>
                  integration.provider === "fitbit" ? syncFitbit() : syncHealthDevice(connection.id))
              }
              onDisconnect={(connection) =>
                void run(integration.provider, "disconnect", () =>
                  integration.provider === "fitbit" ? disconnectFitbit() : deleteHealthDevice(connection.id))
              }
            />
          ))
        )}
        <p className="stat-meta" style={{ marginTop: 12 }}>
          {t("health.originNote")}
        </p>
      </div>
    </div>
  );

type RowProps = {
  integration: HealthIntegration;
  busy: Busy;
  onConnect: () => void;
  onSync: (connection: IntegrationConnection) => void;
  onDisconnect: (connection: IntegrationConnection) => void;
};

function IntegrationRow({ integration, busy, onConnect, onSync, onDisconnect }: RowProps) {
  const { t } = useLocale();
  const state = connectionStateLabel(integration.connection_state);
  const stateText = t(({ connected: "health.stateConnected", connecting: "health.stateConnecting", syncing: "health.stateSyncing", sync_failed: "health.stateSyncFailed", disconnected: "health.stateDisconnected" })[integration.connection_state] as TranslationKey);
  const availabilityText = t(({ native_bridge: "health.availNativeBridge", server_credentials_required: "health.availServerCreds", native_app_required: "health.availNativeApp", manual: "health.availManual" })[integration.availability] as TranslationKey | undefined ?? "health.availUnavailable" as TranslationKey);
  const connected = integration.connections.length > 0;
  // Manual entry is not a device. It is always available and there is nothing to connect or sync, so
  // offering it the same controls would imply a device that does not exist.
  const isDeviceSource = integration.provider !== "manual";
  // Only Fitbit is pull-synced: the server calls its API for a backfill. Health Connect is
  // push-only (an Android app posts records in; there is nothing for the server to pull), and
  // Garmin/Apple Health have no server connector at all, so a Sync button on those rows could
  // only ever fail. Offering one implied a sync that cannot happen.
  const canPullSync = integration.provider === "fitbit";

  return (
    <div className="workout-item" data-testid={`integration-${integration.provider}`}>
      <div
        className="workout-icon"
        style={{ background: `color-mix(in srgb, ${state.tone} 13%, transparent)`, color: state.tone }}
        aria-hidden="true"
      >
        {connected ? <Watch size={20} /> : <Plug size={20} />}
      </div>
      <div className="workout-info">
        <div className="workout-title">{integration.label}</div>
        <div className="workout-meta">
          <span className="badge" data-testid={`state-${integration.provider}`}
            style={{ background: `color-mix(in srgb, ${state.tone} 13%, transparent)`, color: state.tone }}>
            {stateText}
          </span>
          <span>{availabilityText}</span>
        </div>
        {/* The boundary is the server's own statement of what this provider would require, so the
            copy cannot go stale the way a client-side description could. */}
        <p className="provider-boundary">{integration.boundary}</p>
        {integration.connections.map((connection) => (
          <ConnectionRow
            key={connection.id}
            connection={connection}
            busy={busy}
            canSync={canPullSync}
            onSync={() => onSync(connection)}
            onDisconnect={() => onDisconnect(connection)}
          />
        ))}
        {integration.connectable && isDeviceSource && (
          <div style={{ marginTop: 8 }}>
            <button
              className="btn btn-secondary btn-sm"
              onClick={onConnect}
              disabled={busy !== null}
            >
              <Plug size={14} />{" "}
              {busy?.action === "connect" ? t("health.connecting") : t("health.connect", { label: integration.label })}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ConnectionRow({ connection, busy, canSync, onSync, onDisconnect }: {
  connection: IntegrationConnection;
  busy: Busy;
  canSync: boolean;
  onSync: () => void;
  onDisconnect: () => void;
}) {
  const { t } = useLocale();
  const connState = stateOf(connection);
  const state = connectionStateLabel(connState);
  const stateText = t(({ connected: "health.stateConnected", connecting: "health.stateConnecting", syncing: "health.stateSyncing", sync_failed: "health.stateSyncFailed", disconnected: "health.stateDisconnected" })[connState] as TranslationKey);
  const syncFailureKey = ({ unavailable: "health.syncFailUnavailable", auth: "health.syncFailAuth", timeout: "health.syncFailTimeout", malformed: "health.syncFailMalformed" })[connection.last_error ?? ""] as TranslationKey | undefined;
  return (
    <div
      style={{ marginTop: 8, paddingLeft: 12, borderLeft: "2px solid var(--border)" }}
      data-testid={`connection-${connection.id}`}
    >
      <div className="workout-meta">
        <span>{connection.device_name ?? t("health.connectedDevice")}</span>
        <span className="badge" style={{ background: `color-mix(in srgb, ${state.tone} 13%, transparent)`, color: state.tone }}>
          {stateText}
        </span>
      </div>
      <p className="stat-meta">
        {connection.last_sync_at
          ? t("health.lastSync", { when: relativeTime(connection.last_sync_at) })
          : t("health.neverSynced")}
      </p>
      {connection.last_error && (
        <p className="stat-meta" role="status">
          <AlertTriangle size={13} />{" "}
          {/* Known categories explain themselves in full; anything else is shown exactly as the
              server stored it, with underscores spaced, so a new category is never swallowed. */}
          {syncFailureKey ? t(syncFailureKey) : (syncFailureExplanation(connection.last_error) ??
            t("health.lastSyncFailed", { error: connection.last_error.replace(/_/g, " ") }))}
        </p>
      )}
      {connection.permission_status && (
        <p className="stat-meta" role="status" data-testid="permission-notice">
          {/* Phrased as what the device reported, because the server cannot verify these permissions
              itself: they are granted on the handset and are not observable from here. Presenting the
              claim as a verified fact is the actual failure this wording avoids. */}
          <ShieldCheck size={13} /> {t("health.appReports")}{" "}
          {connection.permission_status.replace(/_/g, " ")}.
        </p>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        {canSync && (
          <button className="btn btn-secondary btn-sm" onClick={onSync} disabled={busy !== null}>
            <RefreshCw size={14} /> {busy?.action === "sync" ? t("health.syncingBtn") : t("health.syncNow")}
          </button>
        )}
        <button
          className="btn btn-secondary btn-sm"
          onClick={onDisconnect}
          disabled={busy !== null}
          title={t("health.disconnectTitle")}
        >
          {t("health.disconnect")}
        </button>
      </div>
    </div>
  );
}

}
