package com.fittrack.auth;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

/**
 * Stand-in used when mail is not configured.
 *
 * <p>It logs only that a mail <em>would</em> have been sent — never the token-bearing link, which
 * must not end up in log files. A developer who wants the console-backend behaviour (Django-style)
 * can opt in locally with {@code MAIL_LOG_LINKS=true}; that is deliberately off by default and
 * must stay off in production.
 */
@Service
@ConditionalOnProperty(name = "app.mail.enabled", havingValue = "false", matchIfMissing = true)
public class LoggingAuthMailer implements AuthMailer {

    private static final Logger log = LoggerFactory.getLogger(LoggingAuthMailer.class);

    private final boolean logLinks;
    private final boolean production;

    public LoggingAuthMailer(@Value("${app.mail.log-links:false}") boolean logLinks,
                             @Value("${app.production:false}") boolean production) {
        this.logLinks = logLinks;
        this.production = production;
    }

    @Override
    public void send(String to, String subject, String body) {
        if (logLinks && !production) {
            log.warn("DEV ONLY auth mail to {} subject='{}'\n{}", to, subject, body);
        } else {
            log.warn("Auth mail NOT sent (mail is disabled) to {} subject='{}' — "
                    + "configure MAIL_ENABLED=true with an SMTP server", to, subject);
        }
    }
}
