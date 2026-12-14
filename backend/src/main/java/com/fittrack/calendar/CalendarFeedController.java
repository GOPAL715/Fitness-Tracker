package com.fittrack.calendar;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

/**
 * Calendar subscription endpoints. Token management is authenticated and
 * owner-scoped; the feed itself is public-by-token (see {@link CalendarFeedService})
 * so calendar apps that cannot send our JWT can subscribe to it.
 */
@RestController
@RequestMapping("/api/v1/calendar")
public class CalendarFeedController {

    private final CalendarFeedService service;

    public CalendarFeedController(CalendarFeedService service) {
        this.service = service;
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

    @PostMapping("/token")
    public Map<String, Object> createToken(@AuthenticationPrincipal String user) {
        String raw = service.createToken(owner(user));
        return Map.of("token", raw, "feed_path", "/api/v1/calendar/feed/" + raw + ".ics");
    }

    @DeleteMapping("/token")
    public Map<String, Object> revokeToken(@AuthenticationPrincipal String user) {
        service.revokeToken(owner(user));
        return Map.of("revoked", true);
    }

    @GetMapping(value = "/feed/{token}", produces = "text/calendar")
    public ResponseEntity<byte[]> feed(@PathVariable String token) {
        String ics;
        try {
            ics = service.feed(token);
        } catch (NoSuchElementException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Calendar feed not found");
        }
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "calendar", StandardCharsets.UTF_8))
                .header("Content-Disposition", "attachment; filename=\"fittrack.ics\"")
                .body(ics.getBytes(StandardCharsets.UTF_8));
    }
}
