package com.fittrack.admin;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Deployment administration reads. Every endpoint requires admin status (see {@link AdminService});
 * the frontend asks {@code /access} only to decide whether to show the Admin tab at all.
 */
@RestController
@RequestMapping("/api/v1/admin")
public class AdminController {

    private final AdminService admin;

    public AdminController(AdminService admin) {
        this.admin = admin;
    }

    /**
     * Tab-visibility probe: 200 with {@code admin:false} for signed-in non-admins instead of 403,
     * so ordinary users don't get a console resource error on every page load. The data
     * endpoints below still refuse non-admins with 403.
     */
    @GetMapping("/access")
    public Map<String, Object> access(@AuthenticationPrincipal String principal) {
        UUID userId;
        try {
            userId = UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return Map.of("admin", admin.isAdmin(userId));
    }

    @GetMapping("/overview")
    public Map<String, Object> overview(@AuthenticationPrincipal String principal) {
        admin.requireAdmin(principal);
        return admin.overview();
    }

    @GetMapping("/users")
    public List<Map<String, Object>> users(@AuthenticationPrincipal String principal,
                                           @RequestParam(defaultValue = "100") int limit,
                                           @RequestParam(defaultValue = "0") int offset) {
        admin.requireAdmin(principal);
        return admin.users(limit, offset);
    }

    /** Admin write-actions: enable/disable, grant/revoke admin, override plan. Self-lockout is refused. */
    @PutMapping("/users/{id}")
    public Map<String, Object> updateUser(@AuthenticationPrincipal String principal,
                                          @PathVariable String id,
                                          @RequestBody Map<String, Object> body) {
        UUID caller = admin.requireAdmin(principal);
        UUID target = parseId(id);
        Boolean enabled = body.get("enabled") instanceof Boolean b ? b : null;
        Boolean makeAdmin = body.get("admin") instanceof Boolean b ? b : null;
        String plan = body.get("plan") instanceof String s ? s : null;
        if (caller.equals(target) && Boolean.FALSE.equals(enabled)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "You cannot disable your own admin account");
        }
        if (caller.equals(target) && Boolean.FALSE.equals(makeAdmin)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "You cannot remove your own admin access");
        }
        return admin.updateUser(target, enabled, makeAdmin, plan);
    }

    @DeleteMapping("/users/{id}")
    public Map<String, Object> deleteUser(@AuthenticationPrincipal String principal, @PathVariable String id) {
        UUID caller = admin.requireAdmin(principal);
        UUID target = parseId(id);
        if (caller.equals(target)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "You cannot delete your own admin account from the admin panel");
        }
        return admin.deleteUser(target);
    }

    /** Full JSON backup of every account (application-level; DB restore stays operational). */
    @GetMapping("/backup")
    public Map<String, Object> backup(@AuthenticationPrincipal String principal) {
        admin.requireAdmin(principal);
        return admin.backup();
    }

    private static UUID parseId(String id) {
        try {
            return UUID.fromString(id);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found");
        }
    }
}
