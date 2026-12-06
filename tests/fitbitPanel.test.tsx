// @vitest-environment jsdom
/**
 * Fitbit rows in the integrations panel: Connect goes through the OAuth authorize round-trip
 * (server-minted URL), Sync/Disconnect use the Fitbit endpoints instead of the generic
 * device endpoints.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HealthIntegrationsPanel } from "../src/components/HealthIntegrationsPanel";
import {
  disconnectFitbit,
  getHealthIntegrations,
  startFitbitConnect,
  syncFitbit,
  type IntegrationConnection,
} from "../src/lib/api/healthIntegrationsApi";

vi.mock("../src/lib/api/healthIntegrationsApi", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/api/healthIntegrationsApi")>(
    "../src/lib/api/healthIntegrationsApi",
  );
  return {
    ...actual,
    getHealthIntegrations: vi.fn(),
    startFitbitConnect: vi.fn(),
    syncFitbit: vi.fn(),
    disconnectFitbit: vi.fn(),
  };
});

const mockGet = vi.mocked(getHealthIntegrations);
const mockStart = vi.mocked(startFitbitConnect);
const mockSync = vi.mocked(syncFitbit);
const mockDisconnect = vi.mocked(disconnectFitbit);

const connection: IntegrationConnection = {
  id: "device-1", provider: "fitbit", external_device_id: "fitbit-u1", device_name: "Fitbit",
  device_type: "wearable", status: "Connected", sync_status: "synced", last_error: null,
  last_sync_at: null, awaiting_first_sync: false, permission_status: null,
};

function fitbitIntegration(connections: IntegrationConnection[]) {
  return {
    provider: "fitbit",
    label: "Fitbit",
    availability: "server_credentials_required" as const,
    auth_model: "OAuth",
    credential_model: "none",
    supported_metrics: ["steps"],
    connectable: true,
    boundary: "Connect your Fitbit account with OAuth.",
    connection_state: "disconnected" as const,
    connections,
  };
}

let assignMock: ReturnType<typeof vi.fn>;
const originalLocation = window.location;

beforeEach(() => {
  mockGet.mockReset();
  mockStart.mockReset();
  mockSync.mockReset();
  mockDisconnect.mockReset();
  assignMock = vi.fn();
  // jsdom's Location.assign is read-only, so swap the whole location object for the test.
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: {
      assign: assignMock,
      replace: vi.fn(),
      origin: originalLocation.origin,
      pathname: originalLocation.pathname,
      search: originalLocation.search,
      href: originalLocation.href,
    },
  });
});
afterEach(() => {
  cleanup();
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: originalLocation,
  });
});

describe("Fitbit panel actions", () => {
  it("connect asks the server for the authorize URL and redirects there", async () => {
    mockGet.mockResolvedValue({ integrations: [fitbitIntegration([])] });
    mockStart.mockResolvedValue({ url: "https://www.fitbit.com/oauth2/authorize?state=s1" });

    render(<HealthIntegrationsPanel onRefresh={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /connect fitbit/i }));

    await waitFor(() => expect(mockStart).toHaveBeenCalled());
    expect(String(mockStart.mock.calls[0][0])).toContain("/health/fitbit/callback");
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith(
      "https://www.fitbit.com/oauth2/authorize?state=s1"));
  });

  it("sync and disconnect use the Fitbit endpoints for a Fitbit connection", async () => {
    mockGet.mockResolvedValue({ integrations: [fitbitIntegration([connection])] });
    mockSync.mockResolvedValue({ daysSynced: 7 });
    mockDisconnect.mockResolvedValue({ disconnected: true });

    render(<HealthIntegrationsPanel onRefresh={vi.fn()} />);
    await screen.findByRole("button", { name: /sync now/i });

    fireEvent.click(screen.getByRole("button", { name: /sync now/i }));
    await waitFor(() => expect(mockSync).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /^disconnect$/i }));
    await waitFor(() => expect(mockDisconnect).toHaveBeenCalled());
  });
});
