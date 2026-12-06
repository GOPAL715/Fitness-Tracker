package com.fittrack.health;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.UUID;

/** Fitbit OAuth + sync endpoints. All require a signed-in caller; config is reported honestly. */
@RestController
@RequestMapping("/api/v1/health/fitbit")
public class FitbitController {

    private final FitbitService fitbit;

    public FitbitController(FitbitService fitbit) {
        this.fitbit = fitbit;
    }

    @GetMapping("/config")
    public Map<String, Object> config() {
        return Map.of("enabled", fitbit.isEnabled());
    }

    @GetMapping("/authorize")
    public Map<String, Object> authorize(@AuthenticationPrincipal String principal,
                                         @RequestParam String redirectUri) {
        return Map.of("url", fitbit.authorizeUrl(requireUser(principal), redirectUri));
    }

    @PostMapping("/callback")
    public Map<String, Object> callback(@RequestBody Map<String, String> body) {
        UUID deviceId = fitbit.callback(body.get("code"), body.get("state"), body.get("redirectUri"));
        return Map.of("connected", true, "deviceId", deviceId.toString());
    }

    @PostMapping("/sync")
    public Map<String, Object> sync(@AuthenticationPrincipal String principal) {
        return Map.of("daysSynced", fitbit.sync(requireUser(principal)));
    }

    @DeleteMapping
    public Map<String, Object> disconnect(@AuthenticationPrincipal String principal) {
        fitbit.disconnect(requireUser(principal));
        return Map.of("disconnected", true);
    }

    private static UUID requireUser(String principal) {
        try {
            return UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
