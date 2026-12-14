package com.fittrack.storage;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import software.amazon.awssdk.core.ResponseBytes;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.core.sync.ResponseTransformer;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * The S3 backend mirrors the local-disk contract: bare {@code userId/uuid} keys in the DB,
 * prefix applied only inside the bucket, owner-namespace isolation on read/delete.
 */
class S3PrivateObjectStorageTest {

    private S3Client s3;
    private S3PrivateObjectStorage storage;

    @SuppressWarnings("unchecked")
    private ResponseBytes<GetObjectResponse> bytesResponse(byte[] bytes) {
        ResponseBytes<GetObjectResponse> response = mock(ResponseBytes.class);
        when(response.asByteArray()).thenReturn(bytes);
        return response;
    }

    @BeforeEach
    void setUp() {
        s3 = mock(S3Client.class);
        storage = new S3PrivateObjectStorage(s3, "test-bucket", "pre");
    }

    @Test
    void putWritesPrefixedKeyAndReturnsBareKey() throws Exception {
        when(s3.putObject(any(PutObjectRequest.class), any(RequestBody.class)))
                .thenReturn(PutObjectResponse.builder().build());

        var stored = storage.put("user-1",
                new ByteArrayInputStream("hello".getBytes(StandardCharsets.UTF_8)), "image/jpeg");

        assertThat(stored.key()).startsWith("user-1/");
        assertThat(stored.key()).doesNotContain("pre/");
        assertThat(stored.size()).isEqualTo(5);
        assertThat(stored.contentType()).isEqualTo("image/jpeg");

        ArgumentCaptor<PutObjectRequest> captor = ArgumentCaptor.forClass(PutObjectRequest.class);
        verify(s3).putObject(captor.capture(), any(RequestBody.class));
        assertThat(captor.getValue().bucket()).isEqualTo("test-bucket");
        assertThat(captor.getValue().key()).isEqualTo("pre/" + stored.key());
        assertThat(captor.getValue().contentLength()).isEqualTo(5L);
        assertThat(captor.getValue().contentType()).isEqualTo("image/jpeg");
    }

    @Test
    void readReturnsBytesForOwnKey() throws Exception {
        var response = bytesResponse(new byte[]{1, 2, 3});
        when(s3.getObject(any(GetObjectRequest.class), any(ResponseTransformer.class)))
                .thenReturn(response);

        var content = storage.read("user-1", "user-1/abc");

        assertThat(content.bytes()).containsExactly(1, 2, 3);
        ArgumentCaptor<GetObjectRequest> captor = ArgumentCaptor.forClass(GetObjectRequest.class);
        verify(s3).getObject(captor.capture(), any(ResponseTransformer.class));
        assertThat(captor.getValue().key()).isEqualTo("pre/user-1/abc");
    }

    @Test
    void readRejectsTraversalWithoutTouchingS3() {
        assertThatThrownBy(() -> storage.read("user-1", "../user-2/abc"))
                .isInstanceOf(IOException.class);
        verifyNoInteractions(s3);
    }

    @Test
    void readOfAnotherUsersKeyStaysInCallersNamespace() throws Exception {
        var response = bytesResponse(new byte[0]);
        when(s3.getObject(any(GetObjectRequest.class), any(ResponseTransformer.class)))
                .thenReturn(response);

        storage.read("user-1", "user-2/abc");

        ArgumentCaptor<GetObjectRequest> captor = ArgumentCaptor.forClass(GetObjectRequest.class);
        verify(s3).getObject(captor.capture(), any(ResponseTransformer.class));
        assertThat(captor.getValue().key()).isEqualTo("pre/user-1/user-2/abc");
    }

    @Test
    void deleteUsesPrefixedKey() throws Exception {
        storage.delete("user-1", "user-1/abc");

        ArgumentCaptor<DeleteObjectRequest> captor = ArgumentCaptor.forClass(DeleteObjectRequest.class);
        verify(s3).deleteObject(captor.capture());
        assertThat(captor.getValue().bucket()).isEqualTo("test-bucket");
        assertThat(captor.getValue().key()).isEqualTo("pre/user-1/abc");
    }

    @Test
    void configRequiresBucketWhenS3Selected() {
        assertThatThrownBy(() -> new StorageConfig().s3PrivateObjectStorage("", "", "", "", "", ""))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("STORAGE_BACKEND=s3");
    }
}
