import { apiClient, json, setAuthTokens, getRefreshToken, ApiError } from "./apiClient";

export type AuthUser = { id: string; email: string; enabled?: boolean; emailVerified?: boolean; roles?: string[]; totpEnabled?: boolean; hasAvatar?: boolean; authProvider?: string; [key: string]: unknown };
export type AuthSession = { accessToken: string; refreshToken?: string | null; user: AuthUser };
type AuthResponse = { access_token: string; refresh_token: string; expires_at?: string; token_type?: string; user?: AuthUser };

function session(value: AuthResponse): AuthSession {
  return { accessToken: value.access_token, refreshToken: value.refresh_token, user: value.user ?? { id: "", email: "" } };
}
export async function register(email: string, password: string) { const value = await apiClient<AuthResponse>("/auth/register", { method: "POST", ...json({ email, password }) }); const result = session(value); setAuthTokens(result.accessToken, result.refreshToken); return result; }
export type LoginResult = AuthSession | { requiresTotp: true; tempToken: string };
export async function login(email: string, password: string): Promise<LoginResult> {
  const value = await apiClient<any>("/auth/login", { method: "POST", ...json({ email, password }) });
  if (value?.requiresTotp) return { requiresTotp: true, tempToken: value.tempToken };
  const result = session(value);
  setAuthTokens(result.accessToken, result.refreshToken);
  return result;
}
export async function loginTotp(tempToken: string, code: string) {
  const value = await apiClient<AuthResponse>("/auth/login/totp", { method: "POST", ...json({ tempToken, code }) });
  const result = session(value);
  setAuthTokens(result.accessToken, result.refreshToken);
  return result;
}
export async function changePassword(currentPassword: string, newPassword: string) {
  return apiClient<{ changed: boolean }>("/auth/change-password", { method: "POST", ...json({ currentPassword, newPassword }) });
}
export async function setupTotp() {
  return apiClient<{ secret: string; otpauthUrl: string }>("/auth/2fa/setup", { method: "POST", ...json({}) });
}
export async function confirmTotp(code: string) {
  return apiClient<{ totpEnabled: boolean }>("/auth/2fa/confirm", { method: "POST", ...json({ code }) });
}
export async function disableTotp(password: string, code: string) {
  return apiClient<{ totpEnabled: boolean }>("/auth/2fa/disable", { method: "POST", ...json({ password, code }) });
}
export type AuthSessionInfo = {
  familyId: string; userAgent?: string | null; createdAt?: string | null;
  lastUsedAt?: string | null; expiresAt?: string | null; current: boolean;
};
export async function listSessions() {
  return apiClient<AuthSessionInfo[]>("/auth/sessions");
}
export async function revokeSession(familyId: string) {
  return apiClient<{ revoked: boolean }>(`/auth/sessions/${familyId}`, { method: "DELETE" });
}
/** Global sign-out: kills every session (this one included) server-side. Caller clears local state. */
export async function revokeAllSessions() {
  return apiClient<{ revokedAll: boolean; refreshTokensRevoked: number }>("/auth/sessions/revoke-all", { method: "POST", ...json({}) });
}
export async function refresh(refreshToken: string) { return apiClient<AuthResponse>("/auth/refresh", { method: "POST", ...json({ refreshToken }) }); }
export async function me(): Promise<AuthUser> { return apiClient<AuthUser>("/auth/me"); }
export async function logout() { const currentRefreshToken = getRefreshToken(); try { await apiClient<void>("/auth/logout", { method: "POST", ...json({ refreshToken: currentRefreshToken }) }); } finally { setAuthTokens(null, null); } }
/** Enumeration-safe: the server answers the same whether or not the email has an account. */
export async function requestPasswordReset(email: string) {
  return apiClient<{ accepted: boolean }>("/auth/forgot-password", { method: "POST", ...json({ email }) });
}
export async function resetPassword(token: string, password: string) {
  return apiClient<{ reset: boolean }>("/auth/reset-password", { method: "POST", ...json({ token, password }) });
}
export async function verifyEmailToken(token: string) {
  return apiClient<{ verified: boolean }>("/auth/verify-email", { method: "POST", ...json({ token }) });
}
export async function resendVerification() {
  return apiClient<{ sent: boolean }>("/auth/resend-verification", { method: "POST", ...json({}) });
}
export type GoogleConfig = { enabled: boolean; clientId: string };
export async function getGoogleConfig(): Promise<GoogleConfig> {
  return apiClient<GoogleConfig>("/auth/oauth/google/config");
}
export async function loginWithGoogle(code: string, redirectUri: string) {
  const value = await apiClient<AuthResponse>("/auth/oauth/google", { method: "POST", ...json({ code, redirectUri }) });
  const result = session(value);
  setAuthTokens(result.accessToken, result.refreshToken);
  return result;
}
/** The Google consent URL. The matching redirect URI must be registered in the Google console. */
export function googleSignInUrl(clientId: string): string {
  const redirectUri = `${window.location.origin}/auth/callback`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    access_type: "online",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}
export function googleRedirectUri(): string {
  return `${window.location.origin}/auth/callback`;
}
export function authError(error: unknown): string {
  const message = error instanceof ApiError ? error.message : (error as Error)?.message ?? "";
  const m = message.toLowerCase();
  // Before the generic password branch below: "Current password is incorrect" contains
  // "password" and would otherwise be misreported as a length problem (seen live).
  if (m.includes("current password")) return "Your current password is not correct.";
  if (m.includes("invalid") || m.includes("credentials") || m.includes("unauthorized")) return "That email or password is not correct.";
  if (m.includes("already") || m.includes("exists")) return "An account already exists with that email. Try signing in instead.";
  if (m.includes("verif")) return "Please verify your email first — check your inbox for the verification link.";
  if (m.includes("password")) return "Your password must be at least 8 characters.";
  if (m.includes("email")) return "Please enter a valid email address.";
  if (!message || m.includes("network") || m.includes("fetch") || m.includes("reach")) return "We could not reach the server. Check your connection and try again.";
  return "Something went wrong. Please try again.";
}

