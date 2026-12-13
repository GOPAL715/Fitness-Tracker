// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider, useLocale } from "../src/lib/i18n";
import { AuthProvider } from "../src/lib/auth";
import { setAuthTokens } from "../src/lib/api/apiClient";
import AuthScreen from "../src/views/AuthScreen";
import { LegalView } from "../src/views/LegalView";
import HabitsView from "../src/views/HabitsView";
import TodayView from "../src/views/TodayView";
import ProgressView from "../src/views/ProgressView";
import WorkoutsView from "../src/views/WorkoutsView";
import NutritionView from "../src/views/NutritionView";
import CoachView from "../src/views/CoachView";
import CalendarView from "../src/views/CalendarView";
import { vi } from "vitest";

vi.mock("../src/lib/api/calendarApi", () => ({
  getCalendarSummary: vi.fn(async () => ({
    sessions: [], meals: [], habitLogs: [], bodyMetrics: [], personalRecords: [], days: [],
  })),
}));
import {
  detectLocale, isLocale, translate, SUPPORTED_LOCALES, TRANSLATIONS, LOCALE_STORAGE_KEY,
} from "../src/lib/locales";

function Probe() {
  const { t, locale } = useLocale();
  return <p>{locale}:{t("friends.title")}</p>;
}

afterEach(() => {
  cleanup();
  try { window.localStorage.removeItem(LOCALE_STORAGE_KEY); } catch { /* ignore */ }
});

describe("translate", () => {
  it("returns the English source strings", () => {
    expect(translate("en", "friends.title")).toBe("Friends");
    expect(translate("en", "nav.challenges")).toBe("Challenges");
  });

  it("returns the requested locale and interpolates variables", () => {
    expect(translate("hi", "friends.title")).toBe("दोस्त");
    expect(translate("hi", "friends.waitingFor", { names: "Ana" }))
      .toBe("Ana के स्वीकार करने की प्रतीक्षा है।");
    expect(translate("es", "challenges.participantsIn", { count: 3 })).toBe("3 dentro");
    expect(translate("ja", "common.minutesShort", { count: 40 })).toBe("40 分");
  });

  it("every supported locale carries every English key", () => {
    const englishKeys = Object.keys(TRANSLATIONS.en).sort();
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(TRANSLATIONS[locale]).sort()).toEqual(englishKeys);
    }
  });

  it("falls back gracefully for a key that does not exist", () => {
    expect(translate("hi", "no.such.key" as never)).toBe("no.such.key");
    expect(translate("en", "common.signedInAs")).toBe("Signed in as {email}");
  });

  it("validates locale codes", () => {
    expect(isLocale("hi")).toBe(true);
    expect(isLocale("zh")).toBe(true);
    expect(isLocale("xx")).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(SUPPORTED_LOCALES).toContain("en");
    expect(SUPPORTED_LOCALES.length).toBeGreaterThanOrEqual(9);
  });
});

describe("detectLocale", () => {
  it("prefers the stored choice over the browser language", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "fr");
    expect(detectLocale()).toBe("fr");
  });

  it("ignores an unsupported stored value and defaults to English here", () => {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, "xx");
    expect(detectLocale()).toBe("en");
  });
});

describe("LocaleProvider", () => {
  it("renders the forced locale for its subtree", () => {
    render(
      <LocaleProvider initialLocale="hi">
        <Probe />
      </LocaleProvider>,
    );
    expect(screen.getByText("hi:दोस्त")).toBeTruthy();
  });

  it("defaults to English without a provider (existing tests render bare views)", () => {
    render(<Probe />);
    expect(screen.getByText("en:Friends")).toBeTruthy();
  });

  it("localizes CoachView (3c) in Hindi", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline in test"); }));
    render(
      <LocaleProvider initialLocale="hi">
        <CoachView fallbackInput={{ sessions: [], dailyMetrics: [], profile: null, habits: [], habitLogs: [], meals: [] } as never} />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "AI कोच" })).toBeTruthy();
    expect(screen.getByLabelText(/प्रश्न पूछें/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /जानकारी पाएं/ })).toBeTruthy();
    expect(screen.getByText(/अभी कोई जानकारी नहीं/)).toBeTruthy();
  });

  it("localizes CalendarView (3c) in Hindi", async () => {
    render(
      <LocaleProvider initialLocale="hi">
        <CalendarView />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "कैलेंडर और इतिहास" })).toBeTruthy();
    expect(await screen.findByText(/इस दिन कुछ दर्ज नहीं/)).toBeTruthy();
    expect(screen.getByText(/सब कुछ/)).toBeTruthy();
  });

  it("localizes TodayView (3c) in Hindi including insight templates", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline in test"); }));
    render(
      <LocaleProvider initialLocale="hi">
        <TodayView
          profile={{ display_name: "Asha Kumar" } as never}
          todayMetric={null}
          recent={[]}
          workouts={[]}
          meals={[]}
          habits={[]}
          habitLogs={[]}
          onRefresh={() => undefined}
          onLogWater={async () => undefined}
          onOpenWorkouts={() => undefined}
          onOpenHabits={() => undefined}
          onOpenGoals={() => undefined}
        />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: /आपको देखकर अच्छा लगा, Asha/ })).toBeTruthy();
    expect(screen.getByText(/आज के आंकड़े/)).toBeTruthy();
    expect(screen.getByText(/स्थिर प्रगति भी प्रगति है/)).toBeTruthy();
  });

  it("localizes ProgressView (3c) in Hindi", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline in test"); }));
    render(
      <LocaleProvider initialLocale="hi">
        <ProgressView
          metrics={[]}
          workouts={[]}
          records={[]}
          body={[]}
          sessions={[]}
          goals={[]}
          onRefresh={() => undefined}
        />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "प्रगति" })).toBeTruthy();
    expect(screen.getByText(/आज की तत्परता/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /माप जोड़ें/ }).length).toBeGreaterThan(0);
  });

  it("localizes WorkoutsView (3d) in Hindi", async () => {
    render(
      <LocaleProvider initialLocale="hi">
        <WorkoutsView
          workouts={[]}
          plan={[]}
          sessions={[]}
          templates={[]}
          exercises={[]}
          onRefresh={() => undefined}
        />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "कसरत" })).toBeTruthy();
    expect(screen.getAllByText(/साप्ताहिक योजना/).length).toBeGreaterThan(0);
    expect(screen.getByText(/अभी कोई योजना नहीं/)).toBeTruthy();
  });

  it("localizes NutritionView (3e) in Hindi", async () => {
    render(
      <LocaleProvider initialLocale="hi">
        <NutritionView
          meals={[]}
          mealItems={[]}
          foods={[]}
          profile={null}
          todayMetric={null}
          onRefresh={() => undefined}
        />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "पोषण" })).toBeTruthy();
    expect(screen.getAllByText(/खाना स्कैन/).length).toBeGreaterThan(0);
    expect(screen.getByText(/आज कोई भोजन दर्ज नहीं/)).toBeTruthy();
  });

  it("localizes AuthScreen (3e part 3) in Hindi", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/refresh")) return { ok: false, status: 401, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => ({ enabled: false, clientId: "" }) } as Response;
    }));
    render(
      <LocaleProvider initialLocale="hi">
        <AuthProvider>
          <AuthScreen />
        </AuthProvider>
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "वापस स्वागत है" })).toBeTruthy();
    expect(screen.getByLabelText(/ईमेल पता/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /साइन इन करें/ })).toBeTruthy();
  });

  it("localizes LegalView chrome (3e part 3) in Hindi and notes the English body", async () => {
    render(
      <LocaleProvider initialLocale="hi">
        <LegalView page="privacy" />
      </LocaleProvider>,
    );
    expect(screen.getByRole("heading", { name: "गोपनीयता नीति" })).toBeTruthy();
    expect(screen.getByText(/नीचे पूरा कानूनी पाठ अंग्रेज़ी में दिया गया है/)).toBeTruthy();
    expect(screen.getAllByText(/7 December 2026/).length).toBeGreaterThan(0);
    // The authoritative legal body stays in English.
    expect(screen.getByText(/sent to the AI provider/i)).toBeTruthy();
  });

  it("localizes the coach local fallback and its error (3e part 3) in Hindi", async () => {
    setAuthTokens("test-access-token");
    const reply = (status: number, body: unknown) =>
      ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "POST" && url.includes("/messages")) return reply(502, { error: "Bad Gateway" });
      if (method === "POST" && url.includes("/coach/conversations")) {
        return reply(200, { id: "conv-1", title: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" });
      }
      return reply(200, []);
    }));
    render(
      <LocaleProvider initialLocale="hi">
        <CoachView fallbackInput={{ sessions: 3, totalMinutes: 180, avgSleepHours: 7.1, mealsLogged: 14, habitsTracked: 4 } as never} />
      </LocaleProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /जानकारी पाएं/ }));
    expect(await screen.findByText(/पिछले 7 दिन में आपके अपने रिकॉर्ड यही दिखाते हैं/)).toBeTruthy();
    expect(screen.getByText(/आपने पिछले 7 दिन में 3 वर्कआउट पूरे किए, कुल 180 मिनट/)).toBeTruthy();
    expect(screen.getByText(/आपका औसत 7.1 घंटे नींद प्रति दिन था/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/कोच अस्थायी रूप से अनुपलब्ध है/);
    setAuthTokens(null, null);
  });

  it("localizes HabitsView (3b) in Hindi", async () => {
    render(
      <LocaleProvider initialLocale="hi">
        <HabitsView habits={[]} logs={[]} reminders={[]} onRefresh={() => undefined} />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "आदतें" })).toBeTruthy();
    expect(screen.getByText(/छोटी रोज़ की क्रियाएँ/)).toBeTruthy();
    expect(screen.getByText(/अभी कोई आदत नहीं/)).toBeTruthy();
  });
});
