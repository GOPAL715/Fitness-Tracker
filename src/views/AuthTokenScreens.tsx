import { useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, AlertTriangle, Check, Lock } from "lucide-react";
import { useAuth } from "../lib/auth";
import { googleRedirectUri, resetPassword, verifyEmailToken } from "../lib/api/auth";
import { completeFitbitConnect, syncFitbit } from "../lib/api/healthIntegrationsApi";
import { useLocale } from "../lib/i18n";

/**
 * Full-page screens reached by emailed links and the Google OAuth return.
 *
 * <p>These are deliberately not part of the tab shell: they must work signed-out (a password
 * reset is precisely for someone who cannot sign in), and App renders them before the auth gate.
 * Each reads its parameters from the URL the same way the reminder deep link does.
 */

function tokenFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("token");
}

function goHome() {
  window.location.assign("/");
}

function ScreenShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="auth-page" role="main">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="logo">
            <Activity size={22} color="var(--accent)" />
          </div>
          <span className="brand-name">
            AI <span style={{ color: "var(--accent)" }}>FitTrack</span>
          </span>
        </div>
        <h1 className="auth-title">{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function PasswordResetScreen() {
  const { t } = useLocale();
  const [token] = useState<string | null>(() => tokenFromLocation());
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError(t("token.resetMissing"));
      return;
    }
    if (password.length < 8) {
      setError(t("auth.passwordTooShort"));
      return;
    }
    if (password !== confirm) {
      setError(t("profile.passwordsMismatch"));
      return;
    }
    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch {
      setError(t("token.resetInvalid"));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <ScreenShell title={t("token.passwordUpdatedTitle")}>
        <div className="info-note" role="status">
          {t("token.passwordUpdatedBody")}
        </div>
        <button className="btn auth-submit" type="button" onClick={goHome}>
          {t("token.goToSignIn")}
        </button>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell title={t("token.chooseNewTitle")}>
      <form onSubmit={handleSubmit} className="auth-form">
        {error && (
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}
        <div className="form-group">
          <label className="form-label" htmlFor="new-password">{t("profile.newPasswordLabel")}</label>
          <div className="input-with-icon">
            <Lock size={16} color="var(--text-faint)" />
            <input
              id="new-password"
              className="form-input"
              type="password"
              autoComplete="new-password"
              placeholder={t("profile.newPasswordPlaceholder")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="confirm-password">{t("profile.confirmNewPassword")}</label>
          <div className="input-with-icon">
            <Lock size={16} color="var(--text-faint)" />
            <input
              id="confirm-password"
              className="form-input"
              type="password"
              autoComplete="new-password"
              placeholder={t("token.confirmNewPlaceholder")}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
        </div>
        <button className="btn auth-submit" type="submit" disabled={busy || !token}>
          {busy ? t("auth.pleaseWait") : t("token.setNewPassword")}
        </button>
      </form>
    </ScreenShell>
  );
}

export function VerifyEmailScreen() {
  const { t } = useLocale();
  const [state, setState] = useState<"working" | "done" | "failed">("working");
  const attempted = useRef(false);

  useEffect(() => {
    // Guarded: React dev StrictMode double-invokes effects, and the token is single-use —
    // a second call would fail after the first succeeded.
    if (attempted.current) return;
    attempted.current = true;
    const token = tokenFromLocation();
    if (!token) {
      setState("failed");
      return;
    }
    verifyEmailToken(token)
      .then(() => setState("done"))
      .catch(() => setState("failed"));
  }, []);

  return (
    <ScreenShell title={t("token.verifyTitle")}>
      {state === "working" && <div className="info-note" role="status">{t("token.verifying")}</div>}
      {state === "done" && (
        <>
          <div className="info-note" role="status">
            <Check size={16} style={{ verticalAlign: "middle", marginRight: 6 }} />
            {t("token.verified")}
          </div>
          <button className="btn auth-submit" type="button" onClick={goHome}>
            {t("token.continueApp")}
          </button>
        </>
      )}
      {state === "failed" && (
        <>
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{t("token.verifyInvalid")}</span>
          </div>
          <button className="btn auth-submit" type="button" onClick={goHome}>
            {t("token.backToApp")}
          </button>
        </>
      )}
    </ScreenShell>
  );
}

export function FitbitCallbackScreen({ onDone }: { onDone: () => void }) {
  const { t } = useLocale();
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) {
      setError(t("token.fitbitCancelled"));
      return;
    }
    const redirectUri = `${window.location.origin}/health/fitbit/callback`;
    completeFitbitConnect(code, state, redirectUri)
      .then(async () => {
        // First sync right away so the panel shows real data, then back to the app.
        try { await syncFitbit(); } catch { /* connected is enough; the panel Sync button retries */ }
        onDone();
      })
      .catch(() => setError(t("token.fitbitConnectFail")));
  }, [onDone, t]);

  return (
    <ScreenShell title={t("token.fitbitTitle")}>
      {!error && <div className="info-note" role="status">{t("token.fitbitConnecting")}</div>}
      {error && (
        <>
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
          <button className="btn auth-submit" type="button" onClick={goHome}>
            Back to AI FitTrack
          </button>
        </>
      )}
    </ScreenShell>
  );
}

export function GoogleCallbackScreen({ onDone }: { onDone: () => void }) {
  const { t } = useLocale();
  const { signInWithGoogleCode } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const denied = params.get("error");
    if (denied || !code) {
      setError(t("token.googleCancelled"));
      return;
    }
    signInWithGoogleCode(code, googleRedirectUri())
      .then((result) => {
        if (result.error) {
          setError(t("token.googleFail"));
        } else {
          onDone();
        }
      });
  }, [onDone, signInWithGoogleCode, t]);

  return (
    <ScreenShell title={t("token.googleTitle")}>
      {!error && <div className="info-note" role="status">{t("token.googleCompleting")}</div>}
      {error && (
        <>
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
          <button className="btn auth-submit" type="button" onClick={goHome}>
            {t("token.backToSignIn")}
          </button>
        </>
      )}
    </ScreenShell>
  );
}
