import { useEffect, useState } from "react";
import { Activity, AlertTriangle, Check, CloudOff, LogOut, Menu, Moon, RefreshCw, Sun, X } from "lucide-react";
import { TABS, type Tab } from "../features/navigation/tabs";
import { label as syncLabel, type SyncStatus } from "../lib/offline/syncStatus";
import { useLocale } from "../lib/i18n";
import { LOCALE_NAMES, SUPPORTED_LOCALES, type Locale, type TranslationKey } from "../lib/locales";

/**
 * Full-screen loading state used while starting up or fetching.
 *
 * On the free hosting tier the backend sleeps when idle and the first request after a
 * pause can take up to a minute while it wakes. That used to read as a frozen app, so
 * after a few seconds the screen says so explicitly instead of leaving the spinner to
 * speak for itself. The hint is purely cosmetic: it never retries or alters the load.
 */
export function LoadingScreen({ message }: { message: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 3500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="app">
      <div className="loading-wrap" style={{ minHeight: "100vh" }}>
        <div className="spinner" />
        <p className="loading-text">{message}</p>
        {slow && (
          <p className="loading-text" style={{ fontSize: 12, opacity: 0.75, maxWidth: 360, textAlign: "center", lineHeight: 1.6 }}>
            Still loading — the server sleeps when idle on the free tier, so the first load after a pause can take up to a minute while it wakes up.
          </p>
        )}
      </div>
    </div>
  );
}

/** Full-screen failure state with a retry action. */
export function ErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="app">
      <div className="loading-wrap" style={{ minHeight: "100vh" }}>
        <div className="empty-icon" style={{ background: "color-mix(in srgb, var(--danger) 12%, transparent)" }}>
          <AlertTriangle size={28} color="var(--danger)" />
        </div>
        <p style={{ color: "var(--danger-strong)", fontSize: 15, maxWidth: 340, textAlign: "center", lineHeight: 1.6 }}>
          {message}
        </p>
        <button className="btn" onClick={onRetry}>
          <RefreshCw size={16} /> Try again
        </button>
      </div>
    </div>
  );
}

type AppShellProps = {
  activeTab: Tab;
  onSelectTab: (tab: Tab) => void;
  menuOpen: boolean;
  onToggleMenu: () => void;
  email: string | undefined;
  onSignOut: () => void;
  /** Offline / sync indicator state, rendered in the header. */
  syncStatus?: SyncStatus;
  /** Shows the Admin tab. The server is the real gate; this only hides the entry point. */
  isAdmin?: boolean;
  children: React.ReactNode;
};

/** Compact connectivity and pending-sync indicator shown in the header. */
function SyncIndicator({ status }: { status: SyncStatus }) {
  const offline = status.state === 'offline';
  return (
    <span
      className="sync-indicator"
      data-testid="sync-indicator"
      data-state={status.state}
      role="status"
      aria-live="polite"
      title={'Sync status: ' + status.state}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12,
        color: offline ? 'var(--danger-strong)' : status.state === 'online' ? 'var(--text-muted)' : 'var(--amber)' }}
    >
      {offline && <CloudOff size={13} aria-hidden="true" />}
      <span>{syncLabel(status)}</span>
    </span>
  );
}

/**
 * Light/dark toggle. The initial value comes from <html data-theme>, which the inline
 * script in index.html sets before first paint (stored choice, else OS preference), so
 * this button only flips state from there and persists the choice.
 */
function ThemeToggle() {
  const { t } = useLocale();
  const [theme, setTheme] = useState<string>(() =>
    typeof document !== "undefined" ? (document.documentElement.dataset.theme ?? "dark") : "dark"
  );
  const toggle = () => {
    const next = theme === "light" ? "dark" : "light";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("fittrack-theme", next); } catch { /* private mode: theme still applies this session */ }
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "light" ? "#f8fafc" : "#0b1120");
  };
  const label = theme === "light" ? t("theme.switchToDark") : t("theme.switchToLight");
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={toggle}
      aria-label={label}
      title={label}
    >
      {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
    </button>
  );
}

/** Header language switcher: endonym labels, persisted to this device (like the theme). */
function LanguageSwitcher() {
  const { locale, setLocale, t } = useLocale();
  return (
    <select
      className="form-select"
      style={{ width: "auto", padding: "6px 8px", fontSize: 13 }}
      aria-label={t("common.language")}
      title={t("common.language")}
      value={locale}
      onChange={(e) => setLocale(e.target.value as Locale)}
    >
      {SUPPORTED_LOCALES.map((code) => (
        <option key={code} value={code}>{LOCALE_NAMES[code]}</option>
      ))}
    </select>
  );
}

/** Header, navigation, footer and content frame. */
export function AppShell({
  activeTab,
  onSelectTab,
  menuOpen,
  onToggleMenu,
  email,
  onSignOut,
  syncStatus,
  isAdmin = false,
  children,
}: AppShellProps) {
  const { t } = useLocale();
  const visibleTabs = TABS.filter((tab) => tab.id !== "admin" || isAdmin);
  const tabLabel = (id: Tab) => t(`nav.${id}` as TranslationKey);
  return (
    <div className="app">
      <header className="header">
        <div className="brand">
          <div className="logo">
            <Activity size={22} color="var(--accent)" />
          </div>
          <span className="brand-name">
            AI <span style={{ color: "var(--accent)" }}>FitTrack</span>
          </span>
        </div>

        <nav className="nav">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => onSelectTab(tab.id)}
              className={`nav-btn ${activeTab === tab.id ? "nav-btn-active" : ""}`}
              aria-current={activeTab === tab.id ? "page" : undefined}
            >
              <tab.icon size={17} />
              <span>{tabLabel(tab.id)}</span>
            </button>
          ))}
        </nav>

        <div className="header-actions">
          {syncStatus && <SyncIndicator status={syncStatus} />}
          <LanguageSwitcher />
          <ThemeToggle />
          <button
            className="menu-btn"
            onClick={onToggleMenu}
            aria-label={t("common.toggleMenu")}
            aria-expanded={menuOpen}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
          </button>
          <button className="icon-btn" onClick={onSignOut} title={t("common.signOut")} aria-label={t("common.signOut")}>
            <LogOut size={17} color="var(--text-muted)" />
          </button>
        </div>
      </header>

      {menuOpen && (
        <div className="mobile-nav">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => onSelectTab(tab.id)}
              className={`mobile-nav-btn ${activeTab === tab.id ? "nav-btn-active" : ""}`}
            >
              <tab.icon size={18} />
              <span>{tabLabel(tab.id)}</span>
            </button>
          ))}
        </div>
      )}

      <main className="main">{children}</main>

      <footer className="footer">
        <span className="footer-text">
          <Check size={12} style={{ verticalAlign: "middle", marginRight: 6 }} />
          {t("common.signedInAs", { email: email ?? "" })}
        </span>
      </footer>
    </div>
  );
}


