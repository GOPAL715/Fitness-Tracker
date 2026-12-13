import { useEffect, useState, type FormEvent } from "react";
import { Activity, Mail, Lock, AlertTriangle, ArrowRight } from "lucide-react";
import { useAuth } from "../lib/auth";
import { getGoogleConfig, googleSignInUrl, requestPasswordReset } from "../lib/api/auth";

export default function AuthScreen() {
  const { signIn, signUp, signInWithTotp, cancelTotp, totpPending } = useAuth();
  const [totpCode, setTotpCode] = useState("");
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">("signin");
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);

  // Google sign-in is offered only when the deployment has it configured; a failed probe
  // (older server, network error) simply leaves the button hidden.
  useEffect(() => {
    let active = true;
    getGoogleConfig()
      .then((config) => { if (active && config.enabled && config.clientId) setGoogleClientId(config.clientId); })
      .catch(() => { /* hidden */ });
    return () => { active = false; };
  }, []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (totpPending) {
      setBusy(true);
      const totpResult = await signInWithTotp(totpCode.trim());
      setBusy(false);
      if (totpResult.error) setError(totpResult.error);
      return;
    }

    if (!email.trim() || !email.includes("@")) {
      setError("Please enter a valid email address.");
      return;
    }
    if (mode === "forgot") {
      setBusy(true);
      try {
        await requestPasswordReset(email.trim());
        setNotice("If an account exists for that email, a password reset link is on its way. Check your inbox (and spam folder).");
      } catch {
        setNotice("If an account exists for that email, a password reset link is on its way. Check your inbox (and spam folder).");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (password.length < 8) {
      setError("Your password must be at least 8 characters.");
      return;
    }
    if (mode === "signup" && password !== confirm) {
      setError("Those passwords do not match.");
      return;
    }

    setBusy(true);
    const result = mode === "signin" ? await signIn(email.trim(), password) : await signUp(email.trim(), password);
    setBusy(false);

    if (result.error) {
      setError(result.error);
      return;
    }
    if (mode === "signup") {
      setMode("signin");
      setPassword("");
      setConfirm("");
      setNotice("Your account is ready. Sign in to continue.");
    }
  }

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

        <h1 className="auth-title">{totpPending ? "Check your authenticator" : mode === "signin" ? "Welcome back" : mode === "forgot" ? "Reset your password" : "Create your account"}</h1>
        <p className="auth-sub">
          {totpPending
            ? "Enter the 6-digit code from your authenticator app to finish signing in."
            : mode === "signin"
              ? "Sign in to view your training, nutrition and recovery."
              : mode === "forgot"
                ? "Enter your account email and we will send you a link to choose a new password."
                : "Your workouts, meals and health data stay private to you."}
        </p>

        <form onSubmit={handleSubmit} className="auth-form">
          {error && (
            <div className="form-error" role="alert">
              <AlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}
          {notice && <div className="info-note" role="status">{notice}</div>}

          {totpPending ? (
            <div className="form-group">
              <label className="form-label" htmlFor="totp-code">Authentication code</label>
              <div className="input-with-icon">
                <Lock size={16} color="var(--text-faint)" />
                <input
                  id="totp-code"
                  className="form-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123456"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                />
              </div>
            </div>
          ) : (
          <div className="form-group">
            <label className="form-label" htmlFor="email">Email address</label>
            <div className="input-with-icon">
              <Mail size={16} color="var(--text-faint)" />
              <input
                id="email"
                className="form-input"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>
          )}

          {mode !== "forgot" && !totpPending && (
          <div className="form-group">
            <label className="form-label" htmlFor="password">Password</label>
            <div className="input-with-icon">
              <Lock size={16} color="var(--text-faint)" />
              <input
                id="password"
                className="form-input"
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                placeholder="At least 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>
          )}

          {mode === "signup" && (
            <div className="form-group">
              <label className="form-label" htmlFor="confirm">Confirm password</label>
              <div className="input-with-icon">
                <Lock size={16} color="var(--text-faint)" />
                <input
                  id="confirm"
                  className="form-input"
                  type="password"
                  autoComplete="new-password"
                  placeholder="Re-enter your password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
            </div>
          )}

          <button className="btn auth-submit" type="submit" disabled={busy}>
            {busy ? "Please wait…" : totpPending ? "Verify and sign in" : mode === "signin" ? "Sign in" : mode === "forgot" ? "Send reset link" : "Create account"}
            {!busy && <ArrowRight size={16} />}
          </button>
        </form>

        {mode === "signin" && !totpPending && (
          <div className="auth-switch">
            <button type="button" onClick={() => { setMode("forgot"); setError(null); setNotice(null); }}>
              Forgot password?
            </button>
          </div>
        )}

        {totpPending && (
          <div className="auth-switch">
            <button type="button" onClick={() => { cancelTotp(); setTotpCode(""); }}>
              Use a different account
            </button>
          </div>
        )}

        {googleClientId && mode !== "forgot" && !totpPending && (
          <button
            type="button"
            className="btn auth-submit"
            style={{ marginTop: 10 }}
            onClick={() => { window.location.assign(googleSignInUrl(googleClientId)); }}
          >
            Continue with Google
          </button>
        )}

        <div className="auth-switch">
          {mode === "signin" ? (
            <>
              <span>New to AI FitTrack?</span>
              <button type="button" onClick={() => { setMode("signup"); setError(null); setNotice(null); }}>
                Create an account
              </button>
            </>
          ) : (
            <>
              <span>Already have an account?</span>
              <button type="button" onClick={() => { setMode("signin"); setError(null); setNotice(null); }}>
                Sign in
              </button>
            </>
          )}
        </div>
      </div>

      <p className="auth-footnote">
        Your health data is protected and only visible to your account.{" "}
        <a href="/privacy" style={{ color: "var(--accent)" }}>Privacy Policy</a>
        {" · "}
        <a href="/terms" style={{ color: "var(--accent)" }}>Terms of Service</a>
      </p>
    </div>
  );
}


