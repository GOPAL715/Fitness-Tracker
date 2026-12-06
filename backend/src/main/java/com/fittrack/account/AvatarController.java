package com.fittrack.account;

import com.fittrack.storage.PrivateObjectStorage;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Profile avatar: upload/replace/remove plus reading your own avatar back.
 *
 * <p>Files live in the same private per-user object storage as food-scan images; the row only
 * remembers the storage key and content type. Reading requires the owner's bearer token (the
 * frontend fetches a blob and object-URLs it), so avatars are never publicly enumerable.
 */
@RestController
@RequestMapping("/api/v1/me")
public class AvatarController {

    private static final long MAX_BYTES = 2L * 1024 * 1024;

    private final JdbcTemplate jdbc;
    private final PrivateObjectStorage storage;

    public AvatarController(JdbcTemplate jdbc, PrivateObjectStorage storage) {
        this.jdbc = jdbc;
        this.storage = storage;
    }

    @PutMapping(value = "/avatar", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public Map<String, Object> upload(@AuthenticationPrincipal String principal,
                                      @RequestParam("file") MultipartFile file) {
        UUID userId = requireUser(principal);
        String contentType = file.getContentType();
        if (file.isEmpty() || contentType == null || !contentType.startsWith("image/")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Please choose an image file");
        }
        if (file.getSize() > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Avatar must be at most 2 MB");
        }
        String previous = currentKey(userId);
        PrivateObjectStorage.StoredObject stored;
        try {
            stored = storage.put(userId.toString(), file.getInputStream(), contentType);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Avatar upload failed");
        }
        jdbc.update("update app_users set avatar_storage_key=?, avatar_content_type=? where id=CAST(? AS uuid)",
                stored.key(), contentType, userId.toString());
        if (previous != null && !previous.equals(stored.key())) {
            try {
                storage.delete(userId.toString(), previous);
            } catch (IOException ignored) {
                // Orphaned old object: harmless, and a retry/replace will not compound it.
            }
        }
        return Map.of("hasAvatar", true, "contentType", contentType);
    }

    @GetMapping("/avatar")
    public ResponseEntity<byte[]> avatar(@AuthenticationPrincipal String principal) {
        UUID userId = requireUser(principal);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select avatar_storage_key, avatar_content_type from app_users where id=CAST(? AS uuid)",
                userId.toString());
        if (rows.isEmpty() || rows.get(0).get("avatar_storage_key") == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No avatar");
        }
        String key = String.valueOf(rows.get(0).get("avatar_storage_key"));
        String type = rows.get(0).get("avatar_content_type") instanceof String s ? s : "application/octet-stream";
        try {
            byte[] bytes = storage.read(userId.toString(), key).bytes();
            return ResponseEntity.ok()
                    .cacheControl(CacheControl.noStore())
                    .contentType(MediaType.parseMediaType(type))
                    .body(bytes);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No avatar");
        }
    }

    @DeleteMapping("/avatar")
    public Map<String, Object> remove(@AuthenticationPrincipal String principal) {
        UUID userId = requireUser(principal);
        String previous = currentKey(userId);
        jdbc.update("update app_users set avatar_storage_key=null, avatar_content_type=null where id=CAST(? AS uuid)",
                userId.toString());
        if (previous != null) {
            try {
                storage.delete(userId.toString(), previous);
            } catch (IOException ignored) {
                // Already cleared from the account; an orphan object is inert.
            }
        }
        return Map.of("hasAvatar", false);
    }

    private String currentKey(UUID userId) {
        return jdbc.query("select avatar_storage_key from app_users where id=CAST(? AS uuid)",
                (rs, n) -> rs.getString("avatar_storage_key"), userId.toString())
                .stream().filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    private static UUID requireUser(String principal) {
        try {
            return UUID.fromString(principal);
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }
}
