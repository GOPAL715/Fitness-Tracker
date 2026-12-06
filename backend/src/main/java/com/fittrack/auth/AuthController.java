package com.fittrack.auth;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping({"/api/v1/auth", "/api/auth"})
public class AuthController {

    private final AuthService service;
    private final AccountRecoveryService recovery;
    private final GoogleOAuthService google;
    private final TotpService totp;
    private final AuthActionTokenService actionTokens;

    public AuthController(AuthService service, AccountRecoveryService recovery, GoogleOAuthService google,
                          TotpService totp, AuthActionTokenService actionTokens) {
        this.service = service;
        this.recovery = recovery;
        this.google = google;
        this.totp = totp;
        this.actionTokens = actionTokens;
    }

    @PostMapping("/register")
    public Tokens register(@RequestBody Credentials c,
                           @RequestHeader(value = "User-Agent", required = false) String userAgent) {
        Tokens tokens = service.register(c, userAgent);
        // Sent after the account transaction has committed; mail problems never fail registration.
        recovery.requestEmailVerification((UUID) tokens.user().get("id"));
        return tokens;
    }

    /**
     * Password step. With 2FA enabled the password alone earns only a short-lived challenge
     * token — no session is issued until {@code /login/totp} verifies the code.
     */
    @PostMapping("/login")
    public Object login(@RequestBody Credentials c,
                        @RequestHeader(value = "User-Agent", required = false) String userAgent) {
        User user = service.authenticate(c);
        if (user.isTotpEnabled()) {
            String tempToken = actionTokens.create(user.getId(), TotpService.LOGIN_PURPOSE, Duration.ofMinutes(5));
            return Map.of("requiresTotp", true, "tempToken", tempToken);
        }
        return service.issueTokens(user, userAgent);
    }

    @PostMapping("/login/totp")
    public Tokens loginTotp(@RequestBody Map<String, String> r,
                            @RequestHeader(value = "User-Agent", required = false) String userAgent) {
        return totp.completeLogin(r.get("tempToken"), r.get("code"), userAgent);
    }

    @PostMapping("/refresh")
    public Tokens refresh(@RequestBody Map<String, String> r,
                          @RequestHeader(value = "User-Agent", required = false) String userAgent) {
        return service.rotate(r.get("refreshToken"), userAgent);
    }

    /** Authenticated password change; other sessions are revoked, this one survives. */
    @PostMapping("/change-password")
    public Map<String, Object> changePassword(@AuthenticationPrincipal String id,
                                                @RequestBody Map<String, String> r,
                                                @RequestHeader(value = "Authorization", required = false) String authorization) {
        service.changePassword(AuthService.parsePrincipal(id), r.get("currentPassword"),
                r.get("newPassword"), authorization);
        return Map.of("changed", true);
    }

    @PostMapping("/2fa/setup")
    public Map<String, String> totpSetup(@AuthenticationPrincipal String id) {
        return totp.setupPayload(totp.beginSetup(AuthService.parsePrincipal(id)));
    }

    @PostMapping("/2fa/confirm")
    public Map<String, Object> totpConfirm(@AuthenticationPrincipal String id,
                                           @RequestBody Map<String, String> r) {
        totp.confirmSetup(AuthService.parsePrincipal(id), r.get("code"));
        return Map.of("totpEnabled", true);
    }

    @PostMapping("/2fa/disable")
    public Map<String, Object> totpDisable(@AuthenticationPrincipal String id,
                                           @RequestBody Map<String, String> r) {
        totp.disable(AuthService.parsePrincipal(id), r.get("password"), r.get("code"));
        return Map.of("totpEnabled", false);
    }

    @PostMapping("/logout")
    public void logout(@RequestBody(required = false) Map<String, String> r) {
        service.logout(r == null ? null : r.get("refreshToken"));
    }

    @GetMapping("/me")
    public Map<String, Object> me(@AuthenticationPrincipal String id) {
        return service.me(id);
    }

    /** Enumeration-safe: the response is identical whether or not the email has an account. */
    @PostMapping("/forgot-password")
    public Map<String, Object> forgotPassword(@RequestBody(required = false) Map<String, String> r) {
        recovery.requestPasswordReset(r == null ? null : r.get("email"));
        return Map.of("accepted", true);
    }

    @PostMapping("/reset-password")
    public Map<String, Object> resetPassword(@RequestBody Map<String, String> r) {
        recovery.resetPassword(r.get("token"), r.get("password"));
        return Map.of("reset", true);
    }

    @PostMapping("/verify-email")
    public Map<String, Object> verifyEmail(@RequestBody Map<String, String> r) {
        recovery.verifyEmail(r.get("token"));
        return Map.of("verified", true);
    }

    @PostMapping("/resend-verification")
    public Map<String, Object> resendVerification(@AuthenticationPrincipal String id) {
        // /auth/** is permitAll, so an unauthenticated call reaches here with a null or
        // "anonymousUser" principal rather than a 401 from the security chain; say so plainly
        // instead of a 400 from principal parsing.
        UUID userId;
        try {
            userId = AuthService.parsePrincipal(id);
        } catch (IllegalArgumentException e) {
            throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        recovery.requestEmailVerification(userId);
        return Map.of("sent", true);
    }

    /** Tells the sign-in screen whether to offer Google, and with which public client id. */
    @GetMapping("/oauth/google/config")
    public Map<String, Object> googleConfig() {
        return Map.of("enabled", google.isEnabled(), "clientId", google.clientId());
    }

    @PostMapping("/oauth/google")
    public Tokens googleLogin(@RequestBody Map<String, String> r) {
        return google.login(r.get("code"), r.get("redirectUri"));
    }
}
