package com.fittrack.program;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Guided programs API. All routes are authenticated; ownership rules live in
 * {@link ProgramService}.
 */
@RestController
@RequestMapping("/api/v1/programs")
public class ProgramController {

    private final ProgramService service;

    public ProgramController(ProgramService service) {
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

    @GetMapping
    public List<Map<String, Object>> catalog(@AuthenticationPrincipal String user) {
        return service.catalog(owner(user));
    }

    @GetMapping("/mine")
    public List<Map<String, Object>> mine(@AuthenticationPrincipal String user) {
        return service.mine(owner(user));
    }

    @PostMapping("/{id}/enroll")
    public Map<String, Object> enroll(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.enroll(owner(user), id);
    }

    @PostMapping("/{id}/complete")
    public Map<String, Object> complete(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.complete(owner(user), id);
    }

    @PostMapping("/{id}/drop")
    public Map<String, Object> drop(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.drop(owner(user), id);
    }
}
