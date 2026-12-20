import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useAuth } from "./lib/auth";
import { useLocale } from "./lib/i18n";
import { parseLaunchParams, parseReminderPath, reminderPath } from "./lib/paths";
import { useSyncStatus } from "./lib/offline/useSyncStatus";
import { useAppData } from "./features/appData/useAppData";
import { DEFAULT_TAB, TABS, type Tab } from "./features/navigation/tabs";
import { AppShell, ErrorScreen, LoadingScreen } from "./components/AppShell";
import AuthScreen from "./views/AuthScreen";
import OnboardingScreen from "./views/OnboardingScreen";
import TodayView from "./views/TodayView";

// Feature views are lazy-loaded: the signed-out and first-screen path (auth, onboarding,
// Today) stays in the entry chunk, while each tab's view (including the heavier modals it
// pulls in, like the food scanner and session logger) downloads on first visit. The likely
// next tabs are warmed on an idle timer below so the common switch still feels instant.
const WorkoutsView = lazy(() => import("./views/WorkoutsView"));
const ProgressView = lazy(() => import("./views/ProgressView"));
const NutritionView = lazy(() => import("./views/NutritionView"));
const HabitsView = lazy(() => import("./views/HabitsView"));
const GoalsView = lazy(() => import("./views/GoalsView"));
const CoachView = lazy(() => import("./views/CoachView"));
const CalendarView = lazy(() => import("./views/CalendarView"));
const ProfileView = lazy(() => import("./views/ProfileView"));
const NotificationSettingsView = lazy(() => import("./views/NotificationSettingsView"));
const FriendsView = lazy(() => import("./views/FriendsView"));
const ChallengesView = lazy(() => import("./views/ChallengesView"));
const ReminderDetailView = lazy(() => import("./views/ReminderDetailView"));
const RemindersView = lazy(() => import("./views/RemindersView"));
const ReminderFormModal = lazy(() => import("./views/ReminderFormModal"));
const SessionLogger = lazy(() => import("./views/SessionLogger"));
const AdminView = lazy(() => import("./views/AdminView"));

/** Shown inside the shell while a lazy tab chunk loads; keeps layout stable under the header. */
function TabLoadingFallback() {
  const { t } = useLocale();
  return (
    <div className="loading-wrap" style={{ minHeight: 240 }} role="status" aria-live="polite">
      <div className="spinner" />
      <p className="loading-text">{t("shell.loading")}</p>
    </div>
  );
}
import { FitbitCallbackScreen, GoogleCallbackScreen, PasswordResetScreen, VerifyEmailScreen } from "./views/AuthTokenScreens";
import { LegalView } from "./views/LegalView";
import BiometricLockView from "./views/BiometricLockView";
import { isBiometricLockEnabled } from "./lib/biometricLock";
import { registerDeepLinks, registerNativePush } from "./lib/nativePush";
import { installForegroundHealthSync } from "./lib/backgroundHealthSync";
import { getAdminAccess } from "./lib/api/adminApi";
import { getBillingConfig, getMyPlan, type MyPlan } from "./lib/api/billingApi";
import type { Reminder } from "./lib/api/reminderApi";

/**
 * The reminder id encoded in the current URL, or null.
 *
 * Read through {@link parseReminderPath} so the application and the service worker agree on exactly
 * one definition of a valid reminder path.
 */
function reminderIdFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return parseReminderPath(window.location.pathname);
}

/**
 * Application composition root.
 *
 * Responsibilities are deliberately limited to: deciding which screen to show,
 * holding the current tab, and wiring loaded data into feature views. Session
 * state comes from `useAuth`, data comes from `useAppData`, navigation comes
 * from the tab configuration, and presentation comes from `AppShell`.
 */
export default function App() {
  const { t } = useLocale();
  const { user, loading: authLoading, signOut } = useAuth();
  const app = useAppData();
  const sync = useSyncStatus();

  // PWA shortcut launch (?tab=…&action=…): read once at startup. The tab is validated
  // against the real tab list (admin excluded: it is a probe-gated destination, never a
  // shortcut target); the action fires one-shot after sign-in/data load below.
  const [launch] = useState(() =>
    parseLaunchParams(typeof window !== "undefined" ? window.location.search : null)
  );
  const [tab, setTab] = useState<Tab>(() =>
    launch.tab && launch.tab !== "admin" && TABS.some((t) => t.id === launch.tab)
      ? (launch.tab as Tab)
      : DEFAULT_TAB
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [biometricUnlocked, setBiometricUnlocked] = useState(false);
  const [scanFoodRequests, setScanFoodRequests] = useState(0);
  const launchHandledRef = useRef(false);

  // Phase 15: the one URL-driven view in the app. A reminder deep link replaces the tab content
  // rather than becoming a tenth tab, so the existing nine-tab navigation is untouched.
  //
  // Re-read on focus as well as on load, because the service worker navigates a focused window with
  // client.navigate(), which is a real page load that can land here with a path the SPA has not yet
  // seen. Anything that is not a reminder path leaves the tab state alone.
  const [reminderId, setReminderId] = useState<string | null>(() => reminderIdFromLocation());
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null);

  // Phase 18: the notification settings centre is a sub-view of the profile tab. It is not URL
  // driven, deliberately: only the Phase 15 reminder deep link owns the address bar, so a
  // notification screen cannot become a second route to reason about.
  const [showNotificationSettings, setShowNotificationSettings] = useState(false);

  // The dashboard's "Log today's session" / "Log a workout" actions open the structured session
  // logger. It is owned here rather than inside TodayView because the logger is a full modal that
  // already exists for the Workouts tab, and wiring the optional onQuickLog prop keeps those buttons
  // live instead of leaving them as inert placeholders.
  const [quickLogOpen, setQuickLogOpen] = useState(false);

  // Deployment admins get an extra tab. The probe is a 403 for everyone else; the server
  // re-checks on every admin read regardless of what this flag says.
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      return;
    }
    let active = true;
    // /admin/access answers 200 with `admin:false` for ordinary users (so the probe is not a
    // console 403 on every load), so the flag decides the tab — a 200 alone does not.
    getAdminAccess()
      .then((access) => { if (active) setIsAdmin(access?.admin === true); })
      .catch(() => { if (active) setIsAdmin(false); });
    return () => { active = false; };
  }, [user]);

  // Native push + deep links: register this device's token once signed in (no-ops on web).
  useEffect(() => {
    void registerDeepLinks();
    if (user) void registerNativePush();
  }, [user]);

  // Automatic health sync inside the Android shell (no-op on web/iOS): once the signed-in data
  // has loaded, pull Health Connect on start, on every return to the foreground, and every few
  // minutes while the app stays open, then reload so the Today tab reflects the new step total.
  // The native periodic worker covers the time the app is closed.
  useEffect(() => {
    if (!user || app.loading) return;
    return installForegroundHealthSync(() => {
      void app.reload();
    });
  }, [user, app.loading, app.reload]);

  // Billing is config-gated like admin: probe once per sign-in, hide the card when disabled.
  const [billing, setBilling] = useState<{ enabled: boolean; plan: string; status: string; currentPeriodEnd?: string | null } | null>(null);
  useEffect(() => {
    if (!user) {
      setBilling(null);
      return;
    }
    let active = true;
    getBillingConfig()
      .then(async (config) => {
        if (!active || !config.enabled) return;
        const plan: MyPlan = await getMyPlan();
        if (active) setBilling({ enabled: true, plan: plan.plan, status: plan.status, currentPeriodEnd: plan.currentPeriodEnd });
      })
      .catch(() => { if (active) setBilling(null); });
    return () => { active = false; };
  }, [user]);

  // Warm the likely-next tab chunks after first paint, off the critical path: the imports
  // below are the same module specifiers React.lazy uses, so the browser caches the chunks
  // and a first tab switch afterwards resolves without a network round trip.
  useEffect(() => {
    if (!user) return;
    // Not in tests: background transforms would only contend with the test's own lazy load.
    if (import.meta.env.MODE === "test") return;
    const warm = () => {
      void import("./views/WorkoutsView").catch(() => {});
      void import("./views/NutritionView").catch(() => {});
      void import("./views/ProgressView").catch(() => {});
      void import("./views/ProfileView").catch(() => {});
    };
    const timer = setTimeout(warm, 1500);
    return () => clearTimeout(timer);
  }, [user]);

  // One-shot launch actions, deferred until the signed-in, loaded app can actually honour
  // them (a shortcut tapped while signed out or mid-onboarding fires once those gates pass,
  // and never re-fires on later reloads).
  useEffect(() => {
    if (launchHandledRef.current || !user || app.loading || app.needsOnboarding) return;
    launchHandledRef.current = true;
    if (launch.action === "log-workout") setQuickLogOpen(true);
    if (launch.action === "scan-food") setScanFoodRequests((n) => n + 1);
  }, [user, app.loading, app.needsOnboarding, launch]);

  useEffect(() => {
    const sync = () => setReminderId(reminderIdFromLocation());
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  /**
   * Opens a reminder from inside the app.
   *
   * <p>Goes through the same path layer a push tap does, so a link opened from the list and one opened
   * from a notification land in exactly the same place and share the same validation.
   */
  function openReminder(id: string) {
    if (typeof window !== "undefined" && window.history?.replaceState) {
      window.history.replaceState(null, "", reminderPath(id));
    }
    setReminderId(id);
  }

  /** Returns to the ordinary application, clearing the deep link from the address bar too. */
  function leaveReminder() {
    if (typeof window !== "undefined" && window.history?.replaceState) {
      window.history.replaceState(null, "", "/");
    }
    setReminderId(null);
    setTab("reminders");
  }

  function selectTab(next: Tab) {
    if (reminderId) leaveReminder();
    // Leaving the profile tab discards the notification sub-view, so coming back to Profile lands on
    // the profile itself rather than a settings screen the user navigated away from.
    if (next !== "profile") setShowNotificationSettings(false);
    setTab(next);
    setMenuOpen(false);
  }

  // Emailed-link and OAuth-return screens own the URL before the auth gate: a signed-out user
  // following a reset/verify link (or returning from Google) must land on the action screen,
  // not bounced to a sign-in form that discards the token/code.
  const path = typeof window !== "undefined" ? window.location.pathname : "/";
  if (path.startsWith("/reset-password")) return <PasswordResetScreen />;
  if (path.startsWith("/verify-email")) return <VerifyEmailScreen />;
  if (path.startsWith("/auth/callback")) {
    return <GoogleCallbackScreen onDone={() => window.location.replace("/")} />;
  }
  if (path.startsWith("/health/fitbit/callback")) {
    return <FitbitCallbackScreen onDone={() => window.location.replace("/")} />;
  }
  if (path.startsWith("/privacy")) return <LegalView page="privacy" />;
  if (path.startsWith("/terms")) return <LegalView page="terms" />;
  if (path.startsWith("/delete-account")) return <LegalView page="deleteAccount" />;

  if (authLoading) return <LoadingScreen message={t("shell.starting")} />;
  if (!user) return <AuthScreen />;

  // Biometric app lock (native shells only, opt-in in Profile): until unlocked, nothing
  // signed-in renders. Session-scoped state — a cold app start locks again.
  if (isBiometricLockEnabled() && !biometricUnlocked) {
    return <BiometricLockView onUnlocked={() => setBiometricUnlocked(true)} />;
  }

  // A reminder deep link takes precedence over the tab content, and is rendered inside the same
  // shell so the user keeps the header and sign-out. It is placed after the auth gate deliberately:
  // an unauthenticated deep link must land on the sign-in screen, never on reminder data.
  if (reminderId) {
    return (
      <AppShell
        activeTab={DEFAULT_TAB}
        onSelectTab={selectTab}
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((v) => !v)}
        email={user.email}
        onSignOut={signOut}
        syncStatus={app.refreshing ? { ...sync.status, state: "syncing" } : sync.status}
        isAdmin={isAdmin}
      >
        <Suspense fallback={<TabLoadingFallback />}>
          <ReminderDetailView id={reminderId} onBack={leaveReminder} onEdit={setEditingReminder} />
          {editingReminder && (
            // Closing keeps the reader on the reminder they opened, which is where they started.
            <ReminderFormModal
              reminder={editingReminder}
              onClose={() => setEditingReminder(null)}
              onSaved={() => setEditingReminder(null)}
              onDeleted={() => { setEditingReminder(null); leaveReminder(); }}
            />
          )}
        </Suspense>
      </AppShell>
    );
  }

  if (app.loading) return <LoadingScreen message={t("shell.loadingData")} />;
  if (app.error) return <ErrorScreen message={app.error} onRetry={app.reload} />;
  if (app.needsOnboarding && app.profile) {
    return <OnboardingScreen profile={app.profile} onComplete={app.completeOnboarding} />;
  }

  return (
    <AppShell
      activeTab={tab}
      onSelectTab={selectTab}
      menuOpen={menuOpen}
      onToggleMenu={() => setMenuOpen((v) => !v)}
      email={user.email}
      onSignOut={signOut}
      syncStatus={app.refreshing ? { ...sync.status, state: "syncing" } : sync.status}
      isAdmin={isAdmin}
    >
      <Suspense fallback={<TabLoadingFallback />}>
      {tab === "today" && (
        <TodayView
          profile={app.profile}
          todayMetric={app.todayMetric}
          recent={app.recent}
          workouts={app.workouts}
          meals={app.meals}
          habitLogs={app.habitLogs}
          habits={app.habits}
          onRefresh={app.reload}
          onLogWater={app.logWater}
          onOpenWorkouts={() => selectTab("workouts")}
          onOpenHabits={() => selectTab("habits")}
          onOpenGoals={() => selectTab("goals")}
          onQuickLog={() => setQuickLogOpen(true)}
        />
      )}

      {tab === "workouts" && (
        <WorkoutsView
          workouts={app.workouts}
          plan={app.plan}
          sessions={app.sessions}
          templates={app.templates}
          exercises={app.exercises}
          records={app.records}
          onRefresh={app.reload}
        />
      )}

      {tab === "progress" && (
        <ProgressView
          metrics={app.metrics}
          workouts={app.workouts}
          records={app.records}
          body={app.body}
          sessions={app.sessions}
          goals={app.goals}
          onRefresh={app.reload}
          units={app.profile?.units}
        />
      )}

      {tab === "nutrition" && (
        <NutritionView
          meals={app.meals}
          mealItems={app.mealItems}
          foods={app.foods}
          profile={app.profile}
          todayMetric={app.todayMetric}
          autoOpenScannerSignal={scanFoodRequests}
          onRefresh={app.reload}
        />
      )}

      {tab === "habits" && (
        <HabitsView habits={app.habits} logs={app.habitLogs} reminders={app.reminders} onRefresh={app.reload} />
      )}

      {tab === "goals" && <GoalsView goals={app.goals} profile={app.profile} onRefresh={app.reload} />}

      {tab === "reminders" && <RemindersView onOpen={openReminder} />}

      {tab === "coach" && <CoachView fallbackInput={{
        // Structured sessions count too: previously only quick-logged workouts did, so the
        // fallback summary claimed "no completed workouts" right after a structured log.
        sessions: (app.workouts?.filter((w) => w.completed).length ?? 0)
          + (app.sessions?.filter((s) => s.completed).length ?? 0),
        totalMinutes: (app.workouts ?? []).reduce((sum, w) => sum + (w.duration_minutes ?? 0), 0)
          + (app.sessions ?? []).reduce((sum, s) => sum + (s.duration_minutes ?? 0), 0),
        mealsLogged: app.meals?.length ?? 0,
        habitsTracked: app.habits?.length ?? 0,
      }} />}

      {tab === "calendar" && <CalendarView />}

      {tab === "friends" && <FriendsView />}

      {tab === "challenges" && <ChallengesView />}

      {/* Phase 18: the notification settings centre is a sub-view of Profile rather than a new tab.
          It is a focused screen reached from the profile summary, and giving it a tab would add a
          top-level destination for something that is a setting rather than a daily surface. Keeping
          it local also leaves the shared Tab union and the navigation tests untouched. */}
      {tab === "profile" && !showNotificationSettings && (
        <ProfileView
          profile={app.profile}
          devices={app.devices}
          notifications={app.notifications}
          onRefresh={app.reload}
          onOpenNotificationSettings={() => setShowNotificationSettings(true)}
          onAccountDeleted={signOut}
          billing={billing}
        />
      )}

      {tab === "profile" && showNotificationSettings && (
        <NotificationSettingsView onBack={() => setShowNotificationSettings(false)} />
      )}

      {tab === "admin" && isAdmin && <AdminView />}
      </Suspense>

      {/* The dashboard's quick-log actions open the same structured logger the Workouts tab uses.
          Saved and queued sessions both reload so the dashboard streak, weekly progress and session
          list reflect the new entry immediately. */}
      {quickLogOpen && (
        <Suspense fallback={<TabLoadingFallback />}>
          <SessionLogger
            exercises={app.exercises}
            onClose={() => setQuickLogOpen(false)}
            onSaved={() => { setQuickLogOpen(false); void app.reload(); }}
            onQueued={() => { setQuickLogOpen(false); void app.reload(); }}
          />
        </Suspense>
      )}
    </AppShell>
  );
}


