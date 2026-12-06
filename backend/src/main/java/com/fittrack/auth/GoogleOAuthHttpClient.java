package com.fittrack.auth;

/**
 * The HTTP boundary to Google's OAuth endpoints, isolated so tests can substitute a fake and no
 * test ever talks to the real Google servers.
 */
public interface GoogleOAuthHttpClient {

    /** A verified Google profile: the email is the identity key, {@code emailVerified} Google's word. */
    record GoogleProfile(String email, String name, boolean emailVerified) { }

    /** Exchanges an authorization code for the caller's profile. Throws on any Google-side failure. */
    GoogleProfile exchange(String code, String redirectUri);
}
