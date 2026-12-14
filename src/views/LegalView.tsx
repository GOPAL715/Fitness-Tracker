/**
 * Privacy Policy and Terms of Service pages.
 *
 * <p>Rendered outside the auth gate (like the reset/verify screens) so they are readable
 * before signing up — Google's OAuth verification and Stripe both require public URLs.
 * Operator/contact/jurisdiction below are the deployment's real values (confirmed by the
 * operator); the behaviour described matches what the code actually does.
 *
 * <p>Page chrome (title, effective line, links) is localized; the legal body text itself remains
 * the English authoritative version in every locale, with a short note saying so when the UI
 * language is not English.
 */
import { useLocale } from "../lib/i18n";

const EFFECTIVE = "7 December 2026";
const OPERATOR = "Gudipati Venkata Sesha Satya Surya Gopal";
const CONTACT = "cloud.gopalg@gmail.com";

type Section = { title: string; body: string[] };

const PRIVACY_SECTIONS: Section[] = [
  {
    title: "Who we are",
    body: [
      `${OPERATOR} operates AI FitTrack, a personal fitness tracking service (the "Service"). This policy explains what personal data the Service processes, why, and the controls you have. Contact: ${CONTACT}.`,
    ],
  },
  {
    title: "Data we collect",
    body: [
      "Account data: your email address and a securely hashed password (or your Google profile email when you sign in with Google).",
      "Fitness data you enter or sync: workouts, sets, meals, foods, body measurements, daily health metrics (steps, sleep, heart-rate-derived values, weight), habits, goals and reminders.",
      "Photos you choose to scan for food recognition, and the nutritional results derived from them.",
      "Technical data: sign-in sessions (device user-agent and last-used time, shown in Profile → Security), AI usage counts, and notification delivery records.",
      "Payment data is processed by Stripe; we never store your card number. We store your plan status and Stripe customer reference.",
    ],
  },
  {
    title: "How we use it",
    body: [
      "To provide the dashboard, analytics, reminders and coaching features you use.",
      "To calculate nutrition from the food catalog — nutrition values always come from the catalog, never from an AI model's guess.",
      "When you scan a food photo, the image is sent to the AI provider configured by the deployment solely to identify the foods in it. Do not scan images containing other people or sensitive documents.",
      "To deliver account emails (password reset, verification, weekly digest if you opt in) and, if you enable them, browser push notifications.",
      "To keep the service secure: rate limiting, abuse prevention, and audit of administrative actions.",
    ],
  },
  {
    title: "Sharing",
    body: [
      "We do not sell personal data. Data is shared only with the service providers needed to run the features you use: the AI provider you trigger by scanning or asking the Coach, Stripe for payments, your chosen health provider (e.g. Fitbit) for sync, and our email-sending provider for account mail.",
      "Your weekly leaderboard entry is published only if you explicitly opt in, and shows only your display name plus weekly session/minute aggregates — never health measurements.",
    ],
  },
  {
    title: "Retention and deletion",
    body: [
      "Your data is kept while your account exists. You can export everything we hold about you at any time (Profile → Account → Export my data) and permanently delete your account and all of its data there as well. Deletion removes your rows and stored scan images; backups are purged on their normal rotation.",
    ],
  },
  {
    title: "Your controls",
    body: [
      "Export, correct or delete your data from Profile at any time. Notification and digest preferences are yours to change. Because the Service is a local-first web app, sign-in tokens are stored in your browser's local storage; signing out clears them.",
    ],
  },
  {
    title: "Security",
    body: [
      "Passwords are stored only as strong hashes. Access tokens are short-lived; refresh tokens are stored hashed, rotate on use, and are revoked on password reset/change and when you revoke a session. Transport encryption (HTTPS) is required in production deployments.",
    ],
  },
  {
    title: "Children",
    body: [
      "The Service is not directed at children under 16, and we do not knowingly collect their data.",
    ],
  },
  {
    title: "Changes and contact",
    body: [
      `We may update this policy; material changes will be announced in the app. Effective date: ${EFFECTIVE}. Questions: ${CONTACT}.`,
    ],
  },
];

const TERMS_SECTIONS: Section[] = [
  {
    title: "1. The Service",
    body: [
      "AI FitTrack helps you record and review training, nutrition, habits and health metrics, with optional AI-assisted food recognition and coaching. The Service is provided as-is for personal tracking; it is not a medical device and does not provide medical advice, diagnosis or treatment. Consult a qualified professional for health decisions.",
    ],
  },
  {
    title: "2. Your account",
    body: [
      "You are responsible for keeping your credentials secret and for activity under your account. Notify us via the password-reset flow if you suspect compromise. Optional two-factor authentication is available in Profile → Security and we recommend enabling it.",
      "You must provide accurate information and be at least 16 years old to use the Service.",
    ],
  },
  {
    title: "3. Acceptable use",
    body: [
      "Do not misuse the Service: no unauthorised access to other users' data, no scraping or bulk automation against provider endpoints, no uploading unlawful content, and no interference with the Service's operation. Scan only photos you have the right to upload.",
    ],
  },
  {
    title: "4. Subscriptions and billing (Pro)",
    body: [
      "The Free plan includes daily limits on AI food scans and AI Coach insights. Pro removes those limits. Paid subscriptions are processed by Stripe, renew automatically until cancelled, and can be cancelled at any time — cancellation takes effect at the end of the current period. Prices may change with notice. Except where required by law, payments are non-refundable.",
    ],
  },
  {
    title: "5. Your content",
    body: [
      "You retain ownership of the fitness data, photos and text you submit. You grant us the licence needed to store and process it solely to operate the Service for you (including sending scan images to the configured AI provider at your request).",
    ],
  },
  {
    title: "6. Availability and liability",
    body: [
      "We aim for reliable operation but do not guarantee uninterrupted availability. To the maximum extent permitted by law, we are not liable for indirect or consequential loss arising from use of the Service, and our total liability is limited to amounts you paid us in the preceding 12 months.",
    ],
  },
  {
    title: "7. Termination",
    body: [
      "You may delete your account at any time from Profile. We may suspend or terminate accounts that violate these Terms. On termination, your data is deleted as described in the Privacy Policy.",
    ],
  },
  {
    title: "8. Changes and governing law",
    body: [
      `These Terms may be updated; material changes will be announced in the app. Effective date: ${EFFECTIVE}. These Terms are governed by the laws of India. Questions: ${CONTACT}.`,
    ],
  },
];

const DELETE_ACCOUNT_SECTIONS: Section[] = [
  {
    title: "Delete your account in the app",
    body: [
      "Sign in to AI FitTrack, open Profile → Account, and choose “Delete account”. You will be asked to re-enter your password to confirm. Deletion is permanent and completes immediately for your live data.",
      "Before deleting, you can download everything we hold about you from the same screen (Profile → Account → Export my data), including a JSON export and CSVs of your metrics.",
    ],
  },
  {
    title: "If you cannot sign in",
    body: [
      `Email ${CONTACT} from the email address on your account with the subject “Account deletion”. We will verify ownership of the account and complete the deletion.`,
    ],
  },
  {
    title: "What is deleted",
    body: [
      "Your account, profile, workouts, sets, templates, meals, food scans and their stored images, body and daily health metrics, habits, goals, reminders, device connections, sessions and tokens, and your participation and comments in friends’ challenges are permanently removed.",
      "Data may remain in encrypted backups until they are purged on their normal rotation; backups are never used to restore deleted accounts. Information that must be kept by law (for example limited billing records held by our payment processor) is retained only as required.",
    ],
  },
  {
    title: "What deletion does not do",
    body: [
      "Deleting your account does not cancel a paid subscription billed through Apple, Google or Stripe — cancel it in that store first if you have one. Friends’ copies of shared challenge history that does not identify you may remain in anonymised form.",
    ],
  },
];

export function LegalView({ page }: { page: "privacy" | "terms" | "deleteAccount" }) {
  const { t, locale } = useLocale();
  const isPrivacy = page === "privacy";
  const sections = page === "deleteAccount" ? DELETE_ACCOUNT_SECTIONS : isPrivacy ? PRIVACY_SECTIONS : TERMS_SECTIONS;
  return (
    <div className="auth-page" role="main" style={{ alignItems: "flex-start" }}>
      <div className="auth-card" style={{ maxWidth: 760, textAlign: "left" }}>
        <h1 className="auth-title">{page === "deleteAccount" ? t("legal.deleteAccountTitle") : isPrivacy ? t("legal.privacyTitle") : t("legal.termsTitle")}</h1>
        <p className="auth-sub">{t("legal.effective", { date: EFFECTIVE, operator: OPERATOR })}</p>
        {locale !== "en" && (
          <p className="auth-sub" style={{ fontSize: 12 }}>{t("legal.bodyNote")}</p>
        )}
        {sections.map((section) => (
          <section key={section.title} style={{ marginBottom: 18 }}>
            <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", margin: "0 0 8px" }}>{section.title}</h2>
            {section.body.map((paragraph) => (
              <p key={paragraph.slice(0, 32)} style={{ fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.65, margin: "0 0 8px" }}>
                {paragraph}
              </p>
            ))}
          </section>
        ))}
        <p style={{ fontSize: 13, color: "var(--text-muted)", marginTop: 18 }}>
          <a href="/" style={{ color: "var(--accent)" }}>{t("legal.backToApp")}</a>
          {" · "}
          {isPrivacy
            ? <a href="/terms" style={{ color: "var(--accent)" }}>{t("legal.termsTitle")}</a>
            : <a href="/privacy" style={{ color: "var(--accent)" }}>{t("legal.privacyTitle")}</a>}
          {" · "}
          <a href="/delete-account" style={{ color: "var(--accent)" }}>{t("legal.deleteAccountTitle")}</a>
        </p>
      </div>
    </div>
  );
}
