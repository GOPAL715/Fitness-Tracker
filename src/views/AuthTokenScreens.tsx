import { useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, AlertTriangle, Check, Lock } from "lucide-react";
import { useAuth } from "../lib/auth";
import { googleRedirectUri, resetPassword, verifyEmailToken } from "../lib/api/auth";
import { completeFitbitConnect, syncFitbit } from "../lib/api/healthIntegrationsApi";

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
    <div className="auth-page">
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
      setError("This reset link is missing its token. Request a new password reset from the sign-in screen.");
      return;
    }
    if (password.length < 8) {
      setError("Your password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Those passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await resetPassword(token, password);
      setDone(true);
    } catch {
      setError("This reset link is invalid or has expired. Request a new one from the sign-in screen.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <ScreenShell title="Password updated">
        <div className="info-note" role="status">
          Your password has changed and every previous session was signed out. Sign in with your new password.
        </div>
        <button className="btn auth-submit" type="button" onClick={goHome}>
          Go to sign in
        </button>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell title="Choose a new password">
      <form onSubmit={handleSubmit} className="auth-form">
        {error && (
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}
        <div className="form-group">
          <label className="form-label" htmlFor="new-password">New password</label>
          <div className="input-with-icon">
            <Lock size={16} color="var(--text-faint)" />
            <input
              id="new-password"
              className="form-input"
              type="password"
              autoComplete="new-password"
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="confirm-password">Confirm new password</label>
          <div className="input-with-icon">
            <Lock size={16} color="var(--text-faint)" />
            <input
              id="confirm-password"
              className="form-input"
              type="password"
              autoComplete="new-password"
              placeholder="Re-enter your new password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
        </div>
        <button className="btn auth-submit" type="submit" disabled={busy || !token}>
          {busy ? "Please wait…" : "Set new password"}
        </button>
      </form>
    </ScreenShell>
  );
}

export function VerifyEmailScreen() {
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
    <ScreenShell title="Verify your email">
      {state === "working" && <div className="info-note" role="status">Verifying your email…</div>}
      {state === "done" && (
        <>
          <div className="info-note" role="status">
            <Check size={16} style={{ verticalAlign: "middle", marginRight: 6 }} />
            Your email is verified.
          </div>
          <button className="btn auth-submit" type="button" onClick={goHome}>
            Continue to AI FitTrack
          </button>
        </>
      )}
      {state === "failed" && (
        <>
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>This verification link is invalid or has expired. Sign in and use “Resend verification email” in your profile.</span>
          </div>
          <button className="btn auth-submit" type="button" onClick={goHome}>
            Go to AI FitTrack
          </button>
        </>
      )}
    </ScreenShell>
  );
}

export function FitbitCallbackScreen({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef(false);

  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) {
      setError("Fitbit sign-in was cancelled or did not return the expected parameters.");
      return;
    }
    const redirectUri = `${window.location.origin}/health/fitbit/callback`;
    completeFitbitConnect(code, state, redirectUri)
      .then(async () => {
        // First sync right away so the panel shows real data, then back to the app.
        try { await syncFitbit(); } catch { /* connected is enough; the panel Sync button retries */ }
        onDone();
      })
      .catch(() => setError("Fitbit could not be connected. Please try again from your profile."));
  }, [onDone]);

  return (
    <ScreenShell title="Connecting Fitbit">
      {!error && <div className="info-note" role="status">Connecting your Fitbit account and syncing recent activity…</div>}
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
      setError("Google sign-in was cancelled or failed. You can sign in with your email instead.");
      return;
    }
    signInWithGoogleCode(code, googleRedirectUri())
      .then((result) => {
        if (result.error) {
          setError("Google sign-in could not be completed. Please try again or sign in with your email.");
        } else {
          onDone();
        }
      });
  }, [onDone, signInWithGoogleCode]);

  return (
    <ScreenShell title="Signing you in">
      {!error && <div className="info-note" role="status">Completing Google sign-in…</div>}
      {error && (
        <>
          <div className="form-error" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
          <button className="btn auth-submit" type="button" onClick={goHome}>
            Back to sign in
          </button>
        </>
      )}
    </ScreenShell>
  );
}
