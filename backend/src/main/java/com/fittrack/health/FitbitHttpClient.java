package com.fittrack.health;

import java.time.LocalDate;

/**
 * The HTTP boundary to Fitbit's OAuth + Web API, isolated so tests substitute a fake and no test
 * ever calls the real Fitbit servers.
 */
public interface FitbitHttpClient {

    record TokenResponse(String accessToken, String refreshToken, long expiresInSeconds, String userId) { }

    record DayData(Integer steps, Integer caloriesOut, Double sleepHours) { }

    TokenResponse exchange(String code, String redirectUri);

    TokenResponse refresh(String refreshToken);

    DayData fetchDay(String accessToken, LocalDate date);
}
