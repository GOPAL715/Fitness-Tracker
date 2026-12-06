package com.fittrack.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;

import java.util.Map;

/** Google OAuth code exchange + userinfo, called server-to-server with the client secret. */
@Service
public class RestGoogleOAuthHttpClient implements GoogleOAuthHttpClient {

    private final RestClient http = RestClient.create();
    private final String clientId;
    private final String clientSecret;

    public RestGoogleOAuthHttpClient(@Value("${app.oauth.google.client-id:}") String clientId,
                                     @Value("${app.oauth.google.client-secret:}") String clientSecret) {
        this.clientId = clientId;
        this.clientSecret = clientSecret;
    }

    @Override
    public GoogleProfile exchange(String code, String redirectUri) {
        try {
            LinkedMultiValueMap<String, String> form = new LinkedMultiValueMap<>();
            form.add("grant_type", "authorization_code");
            form.add("code", code);
            form.add("redirect_uri", redirectUri);
            form.add("client_id", clientId);
            form.add("client_secret", clientSecret);
            Map token = http.post()
                    .uri("https://oauth2.googleapis.com/token")
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .body(Map.class);
            Object accessToken = token == null ? null : token.get("access_token");
            if (!(accessToken instanceof String value) || value.isBlank()) {
                throw new IllegalArgumentException("Google sign-in failed");
            }
            Map userinfo = http.get()
                    .uri("https://openidconnect.googleapis.com/v1/userinfo")
                    .header("Authorization", "Bearer " + value)
                    .retrieve()
                    .body(Map.class);
            if (userinfo == null || !(userinfo.get("email") instanceof String email) || email.isBlank()) {
                throw new IllegalArgumentException("Google sign-in failed");
            }
            boolean verified = Boolean.TRUE.equals(userinfo.get("email_verified"))
                    || "true".equals(String.valueOf(userinfo.get("email_verified")));
            Object name = userinfo.get("name");
            return new GoogleProfile(email, name instanceof String s ? s : null, verified);
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (RuntimeException e) {
            // Deliberately generic: Google's error body can echo request details we never surface.
            throw new IllegalArgumentException("Google sign-in failed");
        }
    }
}
