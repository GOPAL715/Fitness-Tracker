package com.fittrack.fasting;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

import java.time.Instant;

/** Request bodies for the fasting endpoints. */
public final class FastingDtos {

    private FastingDtos() {
    }

    /**
     * Start body. {@code targetHours} defaults to 16 in the service when absent;
     * {@code startedAt} is optional so a client that began timing offline can
     * reconcile, and is range-checked there (never in the future).
     */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record StartRequest(
            @Min(value = 1, message = "target_hours must be at least 1")
            @Max(value = 72, message = "target_hours must be at most 72")
            Integer targetHours,
            Instant startedAt) {
    }

    /** End body. {@code endedAt} optional for the same offline-reconcile reason as start. */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record EndRequest(Instant endedAt) {
    }
}
