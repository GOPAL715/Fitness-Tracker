package com.fittrack.auth;

/**
 * Sends the account-recovery mails (password reset and email verification).
 *
 * <p>Two implementations exist, selected by {@code app.mail.enabled}: SMTP when enabled, and a
 * logging stand-in otherwise. The stand-in is what local development and the test suite use; a
 * production deployment that enables the feature must configure a real SMTP server
 * ({@code MAIL_HOST} etc.), because without one the links have nowhere to go.
 */
public interface AuthMailer {
    void send(String to, String subject, String body);
}
