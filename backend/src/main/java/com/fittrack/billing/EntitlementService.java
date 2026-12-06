package com.fittrack.billing;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.util.UUID;

/**
 * Free-plan entitlements: daily AI usage ceilings that bind only non-Pro accounts.
 *
 * <p>Pro users (see {@link BillingService}) are unlimited. Free users get
 * {@code app.billing.free-scan-limit-per-day} food scans and
 * {@code app.billing.free-coach-limit-per-day} coach insights per day (counts are today's
 * rows/attempts, so failed attempts count too — the meter cannot be dodged by failing).
 * A limit of 0 disables that ceiling. Manual logging is never gated.
 */
@Service
public class EntitlementService {

    private final JdbcTemplate jdbc;
    private final int freeScanLimit;
    private final int freeCoachLimit;

    public EntitlementService(JdbcTemplate jdbc,
                              @Value("${app.billing.free-scan-limit-per-day:5}") int freeScanLimit,
                              @Value("${app.billing.free-coach-limit-per-day:5}") int freeCoachLimit) {
        this.jdbc = jdbc;
        this.freeScanLimit = freeScanLimit;
        this.freeCoachLimit = freeCoachLimit;
    }

    public boolean isPro(UUID userId) {
        return jdbc.query("select plan from app_users where id=CAST(? AS uuid)",
                (rs, n) -> rs.getString("plan"), userId.toString())
                .stream().findFirst().map("pro"::equals).orElse(false);
    }

    public void assertScanAllowed(UUID userId) {
        if (isPro(userId) || freeScanLimit <= 0) {
            return;
        }
        long today = count("select count(*) from food_scans where user_id=CAST(? AS uuid) "
                + "and created_at >= current_date", userId);
        if (today >= freeScanLimit) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "Daily food scan limit reached on the Free plan. Upgrade to Pro for unlimited scans.");
        }
    }

    public void assertCoachAllowed(UUID userId) {
        if (isPro(userId) || freeCoachLimit <= 0) {
            return;
        }
        long today = count("select count(*) from ai_usage where user_id=CAST(? AS uuid) "
                + "and feature='coach' and created_at >= current_date", userId);
        if (today >= freeCoachLimit) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,
                    "Daily AI Coach limit reached on the Free plan. Upgrade to Pro for unlimited insights.");
        }
    }

    private long count(String sql, UUID userId) {
        Long value = jdbc.queryForObject(sql, Long.class, userId.toString());
        return value == null ? 0 : value;
    }
}
