package com.fittrack.storage;

import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;

/**
 * S3-compatible {@link PrivateObjectStorage} (AWS S3, Cloudflare R2, MinIO), selected with
 * {@code STORAGE_BACKEND=s3}. Mirrors the local-disk contract exactly:
 *
 * <ul>
 *   <li>returned keys are bare {@code userId/uuid} values — the configured prefix is
 *       storage-internal only, so rows written under one backend stay addressable under
 *       the other;</li>
 *   <li>reads/deletes resolve the key inside the caller's own namespace and reject
 *       traversal, so one user can never address another user's objects;</li>
 *   <li>objects are private (no ACL grants, no public URLs) — callers always read through
 *       the owner-scoped API.</li>
 * </ul>
 *
 * <p>Uploads buffer in memory, which is safe here: the multipart limit bounds bodies to
 * 8 MB. SDK failures surface as {@link IOException}, matching the interface contract.
 */
public class S3PrivateObjectStorage implements PrivateObjectStorage {

    private final S3Client s3;
    private final String bucket;
    private final String prefix;

    S3PrivateObjectStorage(S3Client s3, String bucket, String prefix) {
        this.s3 = s3;
        this.bucket = bucket;
        String p = prefix == null ? "" : prefix;
        this.prefix = p.isEmpty() || p.endsWith("/") ? p : p + "/";
    }

    @Override
    public StoredObject put(String userId, InputStream input, String contentType) throws IOException {
        byte[] bytes = input.readAllBytes();
        String bareKey = userId + "/" + UUID.randomUUID();
        try {
            s3.putObject(
                    PutObjectRequest.builder()
                            .bucket(bucket)
                            .key(prefix + bareKey)
                            .contentType(contentType)
                            .contentLength((long) bytes.length)
                            .build(),
                    RequestBody.fromBytes(bytes));
        } catch (RuntimeException e) {
            throw new IOException("S3 put failed", e);
        }
        return new StoredObject(bareKey, contentType, bytes.length);
    }

    @Override
    public StoredContent read(String userId, String key) throws IOException {
        try {
            byte[] bytes = s3.getObject(
                    GetObjectRequest.builder().bucket(bucket).key(prefix + resolve(userId, key)).build(),
                    ResponseTransformer.toBytes()).asByteArray();
            return new StoredContent(bytes);
        } catch (RuntimeException e) {
            throw new IOException("S3 read failed", e);
        }
    }

    @Override
    public void delete(String userId, String key) throws IOException {
        try {
            s3.deleteObject(
                    DeleteObjectRequest.builder().bucket(bucket).key(prefix + resolve(userId, key)).build());
        } catch (RuntimeException e) {
            throw new IOException("S3 delete failed", e);
        }
    }

    /**
     * Resolves a caller-supplied key to the bare {@code userId/...} form inside the
     * caller's namespace. Keys written by {@link #put} (already {@code userId/uuid}, with
     * or without the storage prefix) round-trip unchanged; anything else is placed under
     * the caller's id, and traversal or empty segments are rejected.
     */
    private String resolve(String userId, String key) throws IOException {
        String bare = key.replace('\\', '/');
        if (!prefix.isEmpty() && bare.startsWith(prefix)) {
            bare = bare.substring(prefix.length());
        }
        String full = bare.startsWith(userId + "/") ? bare : userId + "/" + bare;
        for (String segment : full.split("/")) {
            if (segment.isEmpty() || segment.equals("..")) {
                throw new IOException("Invalid path");
            }
        }
        return full;
    }
}
