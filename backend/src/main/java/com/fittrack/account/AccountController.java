package com.fittrack.account;

import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

/**
 * Account lifecycle endpoints.
 *
 * <p>Deletion targets the authenticated principal only. There is no path or body parameter that
 * can select another user, so cross-account deletion is not expressible.
 */
@RestController
@RequestMapping("/api/v1/me")
public class AccountController {

    private final AccountDeletionService deletion;
    private final AccountExportService export;
    private final com.fittrack.auth.AuthService auth;

    public AccountController(AccountDeletionService deletion, AccountExportService export,
                             com.fittrack.auth.AuthService auth) {
        this.deletion = deletion;
        this.export = export;
        this.auth = auth;
    }

    /** The caller's own data as one JSON document (see {@link AccountExportService}). */
    @GetMapping("/export")
    public Map<String, Object> exportSummary(@AuthenticationPrincipal String user) {
        java.util.UUID userId;
        try {
            userId = java.util.UUID.fromString(user);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        return export.exportUser(userId);
    }

    /**
     * Deletes the caller's account. Password accounts must re-confirm with their current
     * password; Google-created accounts (no usable password exists) delete on session alone.
     * Deleting an already-deleted account stays an idempotent no-op.
     */
    @DeleteMapping
    public Map<String, Object> delete(@AuthenticationPrincipal String user,
                                      @org.springframework.web.bind.annotation.RequestBody(required = false) Map<String, String> body) {
        java.util.UUID userId;
        try {
            userId = java.util.UUID.fromString(user);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        if (auth.userExists(userId) && "password".equals(auth.authProviderOf(userId))) {
            String password = body == null ? null : body.get("password");
            if (!auth.passwordMatches(userId, password)) {
                throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Current password is incorrect");
            }
        }
        AccountDeletionService.DeletionResult result = deletion.deleteAccount(user);
        return Map.of("deleted", result.deleted(),
                "storage_objects_removed", result.storageObjectsRemoved());
    }
}
