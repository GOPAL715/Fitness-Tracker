package com.fittrack.fasting;

import com.fittrack.fasting.FastingDtos.EndRequest;
import com.fittrack.fasting.FastingDtos.StartRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Intermittent fasting: start/stop a timer and review past fasts. Owner-scoped;
 * the account is resolved from the authenticated principal alone, never the body.
 */
@RestController
@RequestMapping("/api/v1/fasting")
public class FastingController {

    private final FastingService fasting;

    public FastingController(FastingService fasting) {
        this.fasting = fasting;
    }

    @GetMapping
    public List<Map<String, Object>> list(@AuthenticationPrincipal String principal) {
        return fasting.list(owner(principal));
    }

    @PostMapping("/start")
    public Map<String, Object> start(@Valid @RequestBody(required = false) StartRequest body,
                                     @AuthenticationPrincipal String principal) {
        Integer target = body == null ? null : body.targetHours();
        java.time.Instant startedAt = body == null ? null : body.startedAt();
        return fasting.start(owner(principal), target, startedAt);
    }

    @PostMapping("/{id}/end")
    public Map<String, Object> end(@PathVariable UUID id,
                                   @Valid @RequestBody(required = false) EndRequest body,
                                   @AuthenticationPrincipal String principal) {
        return fasting.end(owner(principal), id, body == null ? null : body.endedAt());
    }

    @DeleteMapping("/{id}")
    public Map<String, Object> delete(@PathVariable UUID id,
                                      @AuthenticationPrincipal String principal) {
        return fasting.delete(owner(principal), id);
    }

    static UUID owner(String principal) {
        if (principal == null || principal.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        try {
            return UUID.fromString(principal);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
