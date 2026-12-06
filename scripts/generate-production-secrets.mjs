/**
 * Generates the deployment secrets that have no external account behind them and writes them
 * to `.env.production.local` (gitignored — never commit that file):
 *   - JWT_SECRET              (Render can also generate this; kept here so all secrets sit together)
 *   - TOKEN_ENCRYPTION_SECRET (encrypts stored Fitbit OAuth tokens)
 *   - FITTRACK_VAPID_*        (web-push key pair, same encoding as `npm run generate-vapid`)
 *
 * Provider credentials (OpenAI/Gemini, SMTP, Google, Fitbit, Stripe) are NOT generated —
 * they come from your provider accounts and are listed commented in the output file.
 * Values are never printed to the console.
 *
 * Usage:  node scripts/generate-production-secrets.mjs [--force]
 */
import { randomBytes, generateKeyPairSync, createECDH } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const target = resolve(".env.production.local");
if (existsSync(target) && !process.argv.includes("--force")) {
  console.error(`${target} already exists — rerun with --force to replace it.`);
  process.exit(1);
}

const jwtSecret = randomBytes(48).toString("hex");
const tokenEncryptionSecret = randomBytes(32).toString("hex");

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const publicJwk = publicKey.export({ format: "jwk" });
const privateJwk = privateKey.export({ format: "jwk" });
const publicPoint = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(publicJwk.x, "base64url"),
  Buffer.from(publicJwk.y, "base64url"),
]);
const ecdh = createECDH("prime256v1");
ecdh.setPrivateKey(Buffer.from(privateJwk.d, "base64url"));
if (!ecdh.getPublicKey().equals(publicPoint)) {
  throw new Error("generated VAPID pair does not verify");
}

const lines = [
  "# AI FitTrack production secrets — GENERATED LOCALLY. Copy into Render (or your host's",
  "# secret manager). This file is gitignored; never commit it or paste it into chat/tickets.",
  "",
  `JWT_SECRET=${jwtSecret}`,
  `TOKEN_ENCRYPTION_SECRET=${tokenEncryptionSecret}`,
  "FITTRACK_PUSH_ENABLED=true",
  `FITTRACK_VAPID_PUBLIC_KEY=${publicPoint.toString("base64url")}`,
  `FITTRACK_VAPID_PRIVATE_KEY=${privateJwk.d}`,
  "# FITTRACK_VAPID_SUBJECT=mailto:you@your-domain.example",
  "",
  "# Fill these from your provider accounts (see docs/DEPLOYMENT_VERCEL_RENDER.md):",
  "# OPENAI_API_KEY=",
  "# GEMINI_API_KEY=",
  "# AI_PROVIDER=openai",
  "# MAIL_ENABLED=true",
  "# MAIL_HOST=",
  "# MAIL_PORT=587",
  "# MAIL_USERNAME=",
  "# MAIL_PASSWORD=",
  "# MAIL_FROM=no-reply@your-domain.example",
  "# FRONTEND_BASE_URL=https://your-vercel-domain.vercel.app",
  "# GOOGLE_CLIENT_ID=",
  "# GOOGLE_CLIENT_SECRET=",
  "# FITBIT_CLIENT_ID=",
  "# FITBIT_CLIENT_SECRET=",
  "# STRIPE_SECRET_KEY=",
  "# STRIPE_PRICE_ID=price_...",
  "# STRIPE_WEBHOOK_SECRET=whsec_...",
  "# ADMIN_EMAILS=you@example.com",
  "",
];
writeFileSync(target, lines.join("\n"), { mode: 0o600 });
console.log(`Wrote ${target} (JWT_SECRET, TOKEN_ENCRYPTION_SECRET, VAPID pair). Values hidden.`);
console.log("Next: paste them into Render env vars, then deploy per docs/DEPLOYMENT_VERCEL_RENDER.md.");
