import { useEffect, useState, type FormEvent } from "react";
import { Activity, Mail, Lock, AlertTriangle, ArrowRight } from "lucide-react";
import { useAuth } from "../lib/auth";
import { getGoogleConfig, googleSignInUrl, requestPasswordReset } from "../lib/api/auth";
import { useLocale } from "../lib/i18n";

export default function AuthScreen() {
  const { t } = useLocale();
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
      setError(t("auth.invalidEmail"));
      return;
    }
    if (mode === "forgot") {
      setBusy(true);
      try {
        await requestPasswordReset(email.trim());
        setNotice(t("auth.resetNotice"));
      } catch {
        setNotice(t("auth.resetNotice"));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (password.length < 8) {
      setError(t("auth.passwordTooShort"));
      return;
    }
    if (mode === "signup" && password !== confirm) {
      setError(t("profile.passwordsMismatch"));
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
      setNotice(t("auth.accountReady"));
    }
  }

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

        <h1 className="auth-title">{totpPending ? t("auth.titleTotp") : mode === "signin" ? t("auth.titleSignIn") : mode === "forgot" ? t("auth.titleForgot") : t("auth.titleSignUp")}</h1>
        <p className="auth-sub">
          {totpPending
            ? t("auth.subTotp")
            : mode === "signin"
              ? t("auth.subSignIn")
              : mode === "forgot"
                ? t("auth.subForgot")
                : t("auth.subSignUp")}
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
              <label className="form-label" htmlFor="totp-code">{t("auth.codeLabel")}</label>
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
            <label className="form-label" htmlFor="email">{t("auth.emailLabel")}</label>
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
            <label className="form-label" htmlFor="password">{t("auth.passwordLabel")}</label>
            <div className="input-with-icon">
              <Lock size={16} color="var(--text-faint)" />
              <input
                id="password"
                className="form-input"
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                placeholder={t("profile.newPasswordPlaceholder")}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>
          )}

          {mode === "signup" && (
            <div className="form-group">
              <label className="form-label" htmlFor="confirm">{t("auth.confirmLabel")}</label>
              <div className="input-with-icon">
                <Lock size={16} color="var(--text-faint)" />
                <input
                  id="confirm"
                  className="form-input"
                  type="password"
                  autoComplete="new-password"
                  placeholder={t("auth.confirmPlaceholder")}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
            </div>
          )}

          <button className="btn auth-submit" type="submit" disabled={busy}>
            {busy ? t("auth.pleaseWait") : totpPending ? t("auth.verifySignIn") : mode === "signin" ? t("auth.signIn") : mode === "forgot" ? t("auth.sendReset") : t("auth.createAccountBtn")}
            {!busy && <ArrowRight size={16} />}
          </button>
        </form>

        {mode === "signin" && !totpPending && (
          <div className="auth-switch">
            <button type="button" onClick={() => { setMode("forgot"); setError(null); setNotice(null); }}>
              {t("auth.forgotPassword")}
            </button>
          </div>
        )}

        {totpPending && (
          <div className="auth-switch">
            <button type="button" onClick={() => { cancelTotp(); setTotpCode(""); }}>
              {t("auth.differentAccount")}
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
            {t("auth.continueGoogle")}
          </button>
        )}

        <div className="auth-switch">
          {mode === "signin" ? (
            <>
              <span>{t("auth.newHere")}</span>
              <button type="button" onClick={() => { setMode("signup"); setError(null); setNotice(null); }}>
                {t("auth.createAccountLink")}
              </button>
            </>
          ) : (
            <>
              <span>{t("auth.haveAccount")}</span>
              <button type="button" onClick={() => { setMode("signin"); setError(null); setNotice(null); }}>
                {t("auth.signIn")}
              </button>
            </>
          )}
        </div>
      </div>

      <p className="auth-footnote">
        {t("auth.footnoteProtected")}{" "}
        <a href="/privacy" style={{ color: "var(--accent)" }}>{t("legal.privacyTitle")}</a>
        {" · "}
        <a href="/terms" style={{ color: "var(--accent)" }}>{t("legal.termsTitle")}</a>
      </p>
    </div>
  );
}


