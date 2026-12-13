package com.fittrack.activity;

import com.fittrack.activity.ActivityDtos.TrackPoint;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

class ActivityServiceTest {

    @Test
    void haversineMatchesKnownSegment() {
        // ~111.19 m for 0.001 degrees of latitude, ~111.32 m for 0.001 degrees of longitude at the equator.
        double lat = ActivityService.trackDistanceMeters(List.of(
                new TrackPoint(0.0, 0.0, 0L), new TrackPoint(0.001, 0.0, 10L)));
        assertThat(lat).isCloseTo(111.19, within(0.5));
        double lng = ActivityService.trackDistanceMeters(List.of(
                new TrackPoint(0.0, 0.0, 0L), new TrackPoint(0.0, 0.001, 10L)));
        assertThat(lng).isCloseTo(111.32, within(0.5));
    }

    @Test
    void emptyAndSinglePointTracksHaveZeroDistance() {
        assertThat(ActivityService.trackDistanceMeters(List.of())).isZero();
        assertThat(ActivityService.trackDistanceMeters(List.of(new TrackPoint(1.0, 2.0, 0L)))).isZero();
    }
}
