package com.fittrack.auth;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

/**
 * Stand-in used when mail is not configured.
 *
 * <p>In production it logs only that a mail <em>would</em> have been sent — never the token-bearing
 * link, which must not end up in log files. In non-production (local development) the full body is
 * logged, mirroring Django's console email backend, so a developer can follow the reset/verify
 * link without standing up an SMTP server. {@code app.production} is the gate: a deployment that
 * sets {@code APP_PRODUCTION=true} gets the safe behaviour even if mail is left disabled.
 */
@Service
@ConditionalOnProperty(name = "app.mail.enabled", havingValue = "false", matchIfMissing = true)
public class LoggingAuthMailer implements AuthMailer {

    private static final Logger log = LoggerFactory.getLogger(LoggingAuthMailer.class);

    private final boolean production;

    public LoggingAuthMailer(@Value("${app.production:false}") boolean production) {
        this.production = production;
    }

    @Override
    public void send(String to, String subject, String body) {
        if (production) {
            log.warn("Auth mail NOT sent (mail is disabled) to {} subject='{}' — "
                    + "configure MAIL_ENABLED=true with an SMTP server", to, subject);
        } else {
            log.warn("DEV ONLY auth mail to {} subject='{}'\n{}", to, subject, body);
        }
    }
}
