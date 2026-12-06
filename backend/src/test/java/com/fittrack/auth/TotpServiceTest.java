package com.fittrack.auth;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

/** RFC 4226 Appendix D test vectors: the hand-rolled Base32 + HOTP must match the spec exactly. */
class TotpServiceTest {

    private static final String SECRET_ASCII = "12345678901234567890";
    private static final String SECRET_BASE32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    private static final String[] EXPECTED = {
            "755224", "287082", "359152", "969429", "338314",
            "254676", "287922", "162583", "399871", "520489"
    };

    private final TotpService totp = new TotpService(null, null, null, null, null);

    @Test
    @DisplayName("base32 encodes the RFC 4226 seed exactly")
    void base32MatchesRfc() {
        assertThat(TotpService.base32Encode(SECRET_ASCII.getBytes(StandardCharsets.US_ASCII)))
                .isEqualTo(SECRET_BASE32);
        assertThat(new String(TotpService.base32Decode(SECRET_BASE32), StandardCharsets.US_ASCII))
                .isEqualTo(SECRET_ASCII);
    }

    @Test
    @DisplayName("hotp codes match RFC 4226 Appendix D for counters 0-9")
    void hotpMatchesRfcVectors() {
        for (int counter = 0; counter < EXPECTED.length; counter++) {
            Instant when = Instant.ofEpochSecond(counter * 30L);
            assertThat(totp.codeFor(SECRET_BASE32, when))
                    .as("counter %d", counter)
                    .isEqualTo(EXPECTED[counter]);
        }
    }
}
