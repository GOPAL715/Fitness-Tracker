import { useEffect, useState } from "react";
import { Fingerprint } from "lucide-react";
import { useLocale } from "../lib/i18n";
import { unlockWithBiometric } from "../lib/biometricLock";

/**
 * Full-screen biometric lock shown in native shells when the user enabled it in
 * Profile. Prompts automatically on mount; the button retries after a failure.
 * On the web this view is never rendered (the gate checks the platform).
 */
export default function BiometricLockView({ onUnlocked }: { onUnlocked: () => void }) {
  const { t } = useLocale();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function attempt() {
    setBusy(true);
    const ok = await unlockWithBiometric(t("biometric.lockBody"));
    setBusy(false);
    if (ok) onUnlocked();
    else setFailed(true);
  }

  useEffect(() => {
    let live = true;
    void (async () => {
      const ok = await unlockWithBiometric(t("biometric.lockBody"));
      if (!live) return;
      if (ok) onUnlocked();
      else setFailed(true);
    })();
    return () => { live = false; };
    // Auto-prompt once on mount; retries go through the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="auth-page" role="main">
      <div className="auth-card" style={{ textAlign: "center" }}>
        <Fingerprint size={44} color="var(--accent)" style={{ margin: "0 auto 12px" }} />
        <h1 className="auth-title">{t("biometric.lockTitle")}</h1>
        <p className="auth-sub">{t("biometric.lockBody")}</p>
        {failed && (
          <div className="form-error" role="alert" style={{ marginBottom: 12 }}>
            <span>{t("biometric.lockFailed")}</span>
          </div>
        )}
        <button type="button" className="btn" onClick={() => void attempt()} disabled={busy}>
          {t("biometric.lockButton")}
        </button>
      </div>
    </div>
  );
}
