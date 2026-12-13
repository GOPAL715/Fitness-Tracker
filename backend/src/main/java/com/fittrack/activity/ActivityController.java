package com.fittrack.activity;

import com.fittrack.activity.ActivityDtos.CreateActivityRequest;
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

/** GPS outdoor tracks: record a session, list summaries, fetch a route, delete. Owner-scoped. */
@RestController
@RequestMapping("/api/v1/activities")
public class ActivityController {

    private final ActivityService activities;

    public ActivityController(ActivityService activities) {
        this.activities = activities;
    }

    @GetMapping
    public List<Map<String, Object>> list(@AuthenticationPrincipal String principal) {
        return activities.list(owner(principal));
    }

    @PostMapping
    public Map<String, Object> create(@Valid @RequestBody CreateActivityRequest body,
                                      @AuthenticationPrincipal String principal) {
        return activities.create(owner(principal), body);
    }

    @GetMapping("/{id}")
    public Map<String, Object> get(@PathVariable UUID id,
                                   @AuthenticationPrincipal String principal) {
        return activities.get(owner(principal), id);
    }

    @DeleteMapping("/{id}")
    public Map<String, Object> delete(@PathVariable UUID id,
                                      @AuthenticationPrincipal String principal) {
        return activities.delete(owner(principal), id);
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
