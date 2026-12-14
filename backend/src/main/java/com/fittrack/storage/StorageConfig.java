package com.fittrack.storage;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;

import java.net.URI;

/**
 * Wires the S3-compatible {@link PrivateObjectStorage} when {@code STORAGE_BACKEND=s3}.
 * The local-disk implementation ({@link FilePrivateObjectStorage}) is conditional on the
 * same property with {@code matchIfMissing = true}, so exactly one backend bean exists.
 * Path-style access is enabled so MinIO/R2-style endpoints work as well as AWS S3.
 * When explicit access keys are absent, the SDK default credential chain applies
 * (environment, instance role, shared config).
 */
@Configuration
public class StorageConfig {

    @Bean
    @ConditionalOnProperty(name = "app.storage.backend", havingValue = "s3")
    S3PrivateObjectStorage s3PrivateObjectStorage(
            @Value("${app.storage.s3.bucket}") String bucket,
            @Value("${app.storage.s3.prefix:}") String prefix,
            @Value("${app.storage.s3.endpoint:}") String endpoint,
            @Value("${app.storage.s3.region:}") String region,
            @Value("${app.storage.s3.access-key-id:}") String accessKey,
            @Value("${app.storage.s3.secret-access-key:}") String secretKey) {
        if (bucket == null || bucket.isBlank()) {
            throw new IllegalStateException(
                    "app.storage.s3.bucket must be set when STORAGE_BACKEND=s3 "
                            + "(see STORAGE_S3_* in .env.example).");
        }
        var builder = S3Client.builder()
                .region(Region.of(region == null || region.isBlank() ? "us-east-1" : region))
                .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build());
        if (endpoint != null && !endpoint.isBlank()) {
            builder.endpointOverride(URI.create(endpoint));
        }
        if (accessKey != null && !accessKey.isBlank()) {
            builder.credentialsProvider(StaticCredentialsProvider.create(
                    AwsBasicCredentials.create(accessKey, secretKey == null ? "" : secretKey)));
        }
        return new S3PrivateObjectStorage(builder.build(), bucket, prefix);
    }
}
