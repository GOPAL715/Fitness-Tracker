package com.fittrack.push;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.UUID;

/**
 * Native push device registration for the store shells. The token upsert moves a
 * token to its current owner (a phone signing into a different account re-homes
 * its registration), and deletion is strictly owner-scoped. Tokens are bearer
 * delivery addresses, never returned by any endpoint and never logged here.
 */
@RestController
@RequestMapping("/api/v1/push")
public class NativePushController {

    private final JdbcTemplate jdbc;

    public NativePushController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static UUID owner(String principal) {
        if (principal == null || principal.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        try {
            return UUID.fromString(principal);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }

    public record DeviceBody(
            @NotBlank @Size(max = 4096) String token,
            @Pattern(regexp = "android|ios") String platform) {
    }

    @PostMapping("/devices")
    public Map<String, Object> register(@Valid @RequestBody DeviceBody body,
                                        @AuthenticationPrincipal String user) {
        UUID owner = owner(user);
        String platform = body.platform() == null ? "android" : body.platform();
        jdbc.update("insert into native_push_devices(user_id,token,platform) values (CAST(? AS uuid),?,?)"
                        + " on conflict (token) do update set user_id=excluded.user_id,"
                        + " platform=excluded.platform, updated_at=now()",
                owner.toString(), body.token(), platform);
        return Map.of("registered", true, "platform", platform);
    }

    @DeleteMapping("/devices")
    public Map<String, Object> unregister(@Valid @RequestBody DeviceBody body,
                                          @AuthenticationPrincipal String user) {
        UUID owner = owner(user);
        int removed = jdbc.update("delete from native_push_devices where token=? and user_id=CAST(? AS uuid)",
                body.token(), owner.toString());
        return Map.of("removed", removed > 0);
    }
}
