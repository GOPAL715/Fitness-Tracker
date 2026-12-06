package com.fittrack.admin;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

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

    @GetMapping("/access")
    public Map<String, Object> access(@AuthenticationPrincipal String principal) {
        admin.requireAdmin(principal);
        return Map.of("admin", true);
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
}
