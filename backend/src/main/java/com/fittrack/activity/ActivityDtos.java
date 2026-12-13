package com.fittrack.activity;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;

/** Request bodies for outdoor activity recording. */
public final class ActivityDtos {

    private ActivityDtos() {
    }

    /** One GPS sample. {@code t} is epoch seconds; accuracy filtering happens on the client. */
    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record TrackPoint(
            @NotNull Double lat,
            @NotNull Double lng,
            @NotNull Long t) {
    }

    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record CreateActivityRequest(
            @NotBlank @Size(max = 20) String activityType,
            @Size(max = 120) String title,
            @NotNull Instant startedAt,
            @NotNull Instant endedAt,
            @NotEmpty @Size(max = 5000, message = "points must be at most 5000")
            @Valid List<TrackPoint> points) {
    }
}
