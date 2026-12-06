package com.fittrack.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * "Continue with Google" sign-in.
 *
 * <p>Enabled only when both {@code GOOGLE_CLIENT_ID} and {@code GOOGLE_CLIENT_SECRET} are set —
 * the same configure-to-activate pattern as the AI providers and web push. When disabled, the
 * config endpoint tells the frontend to hide the button and an exchange attempt is a clean 503.
 * The identity created here is a normal account (find-or-create by email in {@link AuthService}),
 * so every existing session, profile and ownership rule applies unchanged.
 */
@Service
public class GoogleOAuthService {

    private final GoogleOAuthHttpClient http;
    private final AuthService auth;
    private final String clientId;
    private final String clientSecret;

    public GoogleOAuthService(GoogleOAuthHttpClient http, AuthService auth,
                              @Value("${app.oauth.google.client-id:}") String clientId,
                              @Value("${app.oauth.google.client-secret:}") String clientSecret) {
        this.http = http;
        this.auth = auth;
        this.clientId = clientId;
        this.clientSecret = clientSecret;
    }

    public boolean isEnabled() {
        return clientId != null && !clientId.isBlank() && clientSecret != null && !clientSecret.isBlank();
    }

    public String clientId() {
        return clientId == null ? "" : clientId;
    }

    public Tokens login(String code, String redirectUri) {
        if (!isEnabled()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Google sign-in is not configured on this deployment");
        }
        if (code == null || code.isBlank()) {
            throw new IllegalArgumentException("Missing authorization code");
        }
        GoogleOAuthHttpClient.GoogleProfile profile = http.exchange(code, redirectUri);
        return auth.oauthLogin(profile.email(), profile.emailVerified());
    }
}
