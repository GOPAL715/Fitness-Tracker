package com.fittrack.auth;

import com.fittrack.health.TokenCipher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

/**
 * TOTP two-factor authentication (RFC 6238): setup/confirm/disable, plus the login challenge.
 *
 * <p>The shared secret is stored only AES-GCM-encrypted ({@link TokenCipher}); the plaintext
 * secret is returned exactly once, at setup, for the user to enrol in their authenticator app.
 * Codes are 6 digits, 30-second steps, accepted with a ±1 step window for clock skew. After a
 * correct password, a user with 2FA enabled gets only a 5-minute single-use challenge token —
 * no session tokens are issued until the code verifies.
 */
@Service
public class TotpService {

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final char[] BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".toCharArray();
    private static final Duration STEP = Duration.ofSeconds(30);
    public static final String LOGIN_PURPOSE = "totp_login";

    private final UserRepository users;
    private final PasswordEncoder encoder;
    private final TokenCipher cipher;
    private final AuthActionTokenService tokens;
    private final AuthService auth;

    public TotpService(UserRepository users, PasswordEncoder encoder, TokenCipher cipher,
                       AuthActionTokenService tokens, AuthService auth) {
        this.users = users;
        this.encoder = encoder;
        this.cipher = cipher;
        this.tokens = tokens;
        this.auth = auth;
    }

    public record Setup(String secret, String otpauthUrl) { }

    /** Generates and stores (encrypted) a fresh secret; enrolment completes at confirm. */
    @Transactional
    public Setup beginSetup(UUID userId) {
        User user = load(userId);
        byte[] raw = new byte[20];
        RANDOM.nextBytes(raw);
        String secret = base32Encode(raw);
        user.setTotpSecretEncrypted(cipher.encrypt(secret));
        users.save(user);
        String label = URLEncoder.encode("AI FitTrack:" + user.getEmail(), StandardCharsets.UTF_8);
        String url = "otpauth://totp/" + label + "?secret=" + secret
                + "&issuer=AI%20FitTrack&algorithm=SHA1&digits=6&period=30";
        return new Setup(secret, url);
    }

    @Transactional
    public void confirmSetup(UUID userId, String code) {
        User user = load(userId);
        String secret = decryptSecret(user);
        if (!verify(secret, code)) {
            throw new IllegalArgumentException("Invalid authentication code");
        }
        user.setTotpEnabled(true);
        users.save(user);
    }

    @Transactional
    public void disable(UUID userId, String password, String code) {
        User user = load(userId);
        if (password == null || !encoder.matches(password, user.getPasswordHash())) {
            throw new IllegalArgumentException("Current password is incorrect");
        }
        if (user.isTotpEnabled() && !verify(decryptSecret(user), code)) {
            throw new IllegalArgumentException("Invalid authentication code");
        }
        user.setTotpEnabled(false);
        user.setTotpSecretEncrypted(null);
        users.save(user);
    }

    /** Completes a password login that was parked for the second factor. */
    @Transactional
    public Tokens completeLogin(String tempToken, String code, String userAgent) {
        // Peek first so a mistyped code does not burn the challenge; consume (atomic) only
        // after the code verifies, which is what makes the challenge single-use.
        UUID userId = tokens.peek(tempToken, LOGIN_PURPOSE);
        User user = load(userId);
        if (!user.isTotpEnabled() || !verify(decryptSecret(user), code)) {
            throw new IllegalArgumentException("Invalid authentication code");
        }
        tokens.consume(tempToken, LOGIN_PURPOSE);
        return auth.completeTotpLogin(userId, userAgent);
    }

    /** The 6-digit code for a secret at an instant (also used by tests with known vectors). */
    public String codeFor(String base32Secret, Instant when) {
        long counter = when.getEpochSecond() / STEP.toSeconds();
        return hotp(base32Secret, counter);
    }

    public boolean verify(String base32Secret, String code) {
        if (base32Secret == null || code == null) {
            return false;
        }
        String cleaned = code.replace(" ", "").trim();
        if (!cleaned.matches("\\d{6}")) {
            return false;
        }
        long counter = Instant.now().getEpochSecond() / STEP.toSeconds();
        for (long step = counter - 1; step <= counter + 1; step++) {
            if (hotp(base32Secret, step).equals(cleaned)) {
                return true;
            }
        }
        return false;
    }

    private String hotp(String base32Secret, long counter) {
        byte[] keyBytes = base32Decode(base32Secret.toUpperCase(java.util.Locale.ROOT));
        byte[] message = new byte[8];
        long value = counter;
        for (int i = 7; i >= 0; i--) {
            message[i] = (byte) (value & 0xff);
            value >>= 8;
        }
        byte[] hash;
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(keyBytes, "HmacSHA1"));
            hash = mac.doFinal(message);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        int offset = hash[hash.length - 1] & 0x0f;
        int binary = ((hash[offset] & 0x7f) << 24)
                | ((hash[offset + 1] & 0xff) << 16)
                | ((hash[offset + 2] & 0xff) << 8)
                | (hash[offset + 3] & 0xff);
        return String.format("%06d", binary % 1_000_000);
    }

    /** RFC 4648 Base32 without padding (20-byte secrets encode to exactly 32 chars). */
    static String base32Encode(byte[] data) {
        StringBuilder out = new StringBuilder();
        int buffer = 0;
        int bits = 0;
        for (byte b : data) {
            buffer = (buffer << 8) | (b & 0xff);
            bits += 8;
            while (bits >= 5) {
                out.append(BASE32_ALPHABET[(buffer >> (bits - 5)) & 0x1f]);
                bits -= 5;
            }
        }
        if (bits > 0) {
            out.append(BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f]);
        }
        return out.toString();
    }

    static byte[] base32Decode(String input) {
        String cleaned = input.replace("=", "").trim();
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        int buffer = 0;
        int bits = 0;
        for (char c : cleaned.toCharArray()) {
            int value = indexOfBase32(c);
            if (value < 0) {
                throw new IllegalArgumentException("Invalid authentication code");
            }
            buffer = (buffer << 5) | value;
            bits += 5;
            if (bits >= 8) {
                out.write((buffer >> (bits - 8)) & 0xff);
                bits -= 8;
            }
        }
        return out.toByteArray();
    }

    private static int indexOfBase32(char c) {
        if (c >= 'A' && c <= 'Z') return c - 'A';
        if (c >= '2' && c <= '7') return 26 + (c - '2');
        return -1;
    }

    private String decryptSecret(User user) {
        if (user.getTotpSecretEncrypted() == null) {
            throw new IllegalArgumentException("Two-factor authentication has not been set up");
        }
        return cipher.decrypt(user.getTotpSecretEncrypted());
    }

    private User load(UUID userId) {
        return users.findById(userId)
                .orElseThrow(() -> new IllegalArgumentException("Invalid or expired token"));
    }

    /** Shape helper for controllers: {@code {secret, otpauthUrl}} for the setup response. */
    public Map<String, String> setupPayload(Setup setup) {
        return Map.of("secret", setup.secret(), "otpauthUrl", setup.otpauthUrl());
    }
}
