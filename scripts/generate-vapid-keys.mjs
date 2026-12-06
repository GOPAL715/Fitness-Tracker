/**
 * Generates a VAPID key pair for web push (RFC 8292), in the exact encodings the Java backend's
 * web-push library expects:
 *   - FITTRACK_VAPID_PUBLIC_KEY: base64url of the uncompressed P-256 point (0x04 || X || Y)
 *   - FITTRACK_VAPID_PRIVATE_KEY: base64url of the raw 32-byte private scalar
 *
 * Usage:  npm run generate-vapid
 *
 * The private key is a secret: put it only in the deployment's environment, never in git.
 * The pair is self-verified before printing (the public point is re-derived from the private JWK
 * and compared), so a truncated or mismatched printout cannot silently disable delivery.
 */
import { createECDH, generateKeyPairSync, createPublicKey } from "node:crypto";

function base64url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const publicJwk = publicKey.export({ format: "jwk" });
const privateJwk = privateKey.export({ format: "jwk" });

const publicPoint = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(publicJwk.x, "base64url"),
  Buffer.from(publicJwk.y, "base64url"),
]);
const publicEncoded = base64url(publicPoint);
const privateEncoded = privateJwk.d;

if (publicPoint.length !== 65 || publicPoint[0] !== 0x04) {
  throw new Error("public key is not an uncompressed P-256 point");
}
if (Buffer.from(privateEncoded, "base64url").length !== 32) {
  throw new Error("private key is not a 32-byte scalar");
}

// Re-derive the public point from the private scalar alone and compare.
const ecdh = createECDH("prime256v1");
ecdh.setPrivateKey(Buffer.from(privateEncoded, "base64url"));
const derived = ecdh.getPublicKey();
if (!derived.equals(publicPoint)) {
  throw new Error("generated pair does not verify (derived public key differs)");
}
const roundTripped = createPublicKey(privateKey).export({ format: "jwk" });
if (roundTripped.x !== publicJwk.x || roundTripped.y !== publicJwk.y) {
  throw new Error("generated pair does not verify (JWK round-trip differs)");
}
console.log("# Add these to the backend environment (private key stays server-side, never in git):");
console.log("FITTRACK_PUSH_ENABLED=true");
console.log(`FITTRACK_VAPID_PUBLIC_KEY=${publicEncoded}`);
console.log(`FITTRACK_VAPID_PRIVATE_KEY=${privateEncoded}`);
console.log("# FITTRACK_VAPID_SUBJECT=mailto:you@example.com  (operator contact, RFC 8292)");
