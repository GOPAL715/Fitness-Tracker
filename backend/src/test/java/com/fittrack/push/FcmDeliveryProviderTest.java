package com.fittrack.push;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fittrack.reminder.FailureCategory;
import com.fittrack.reminder.NotificationDeliveryProvider;
import com.fittrack.reminder.NotificationDeliveryProvider.Outcome;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * FCM provider behaviour against a scripted transport: OAuth JWT exchange, accepted
 * send, UNREGISTERED cleanup, and the unconfigured no-op. No Firebase project needed.
 */
class FcmDeliveryProviderTest {

    private JdbcTemplate jdbc;
    private PushProperties properties;
    private FakeTransport transport;
    private FcmDeliveryProvider provider;

    static class FakeTransport implements FcmTransport {
        FcmTransport.Response sendResponse = new FcmTransport.Response(200, "{}");
        String lastTokenUrl;
        String lastSendUrl;
        String lastSendBody;
        int tokenCalls;

        @Override
        public Response post(String url, Map<String, String> headers, String body) {
            if (url.contains("oauth2")) {
                tokenCalls++;
                lastTokenUrl = url;
                return new Response(200, "{\"access_token\":\"test-access\",\"expires_in\":3600}");
            }
            lastSendUrl = url;
            lastSendBody = body;
            return sendResponse;
        }
    }

    @BeforeEach
    void setUp() throws Exception {
        jdbc = mock(JdbcTemplate.class);
        when(jdbc.queryForList(anyString(), eq(String.class), any())).thenReturn(List.of("device-token-1"));
        when(jdbc.update(anyString(), (Object[]) any())).thenReturn(1);
        properties = new PushProperties();
        KeyPair kp = KeyPairGenerator.getInstance("RSA").generateKeyPair();
        String pem = "-----BEGIN PRIVATE KEY-----\n"
                + Base64.getMimeEncoder(64, "\n".getBytes()).encodeToString(kp.getPrivate().getEncoded())
                + "\n-----END PRIVATE KEY-----";
        String serviceAccount = new ObjectMapper().writeValueAsString(Map.of(
                "type", "service_account",
                "client_email", "fcm@test-project.iam.gserviceaccount.com",
                "private_key", pem,
                "token_uri", "https://oauth2.test/token"));
        properties.getNativePush().setProjectId("test-project");
        properties.getNativePush().setServiceAccountJson(serviceAccount);
        transport = new FakeTransport();
        provider = new FcmDeliveryProvider(jdbc, properties, new ObjectMapper(), transport);
    }

    private NotificationDeliveryProvider.DeliveryRequest request() {
        return new NotificationDeliveryProvider.DeliveryRequest(
                UUID.randomUUID(), UUID.randomUUID(), "Time to train", "Session starts now", Instant.now());
    }

    @Test
    void deliversAfterExchangingTheServiceAccountJwt() {
        Outcome outcome = provider.deliver(request());
        assertThat(outcome).isEqualTo(Outcome.DELIVERED);
        assertThat(transport.tokenCalls).isEqualTo(1);
        assertThat(transport.lastSendUrl).contains("projects/test-project/messages:send");
        assertThat(transport.lastSendBody).contains("device-token-1").contains("Time to train");
    }

    @Test
    void deletesUnregisteredDeviceTokensAndReportsPermanentWhenNoneRemain() {
        transport.sendResponse = new FcmTransport.Response(404,
                "{\"error\":{\"status\":\"UNREGISTERED\"}}");
        Outcome outcome = provider.deliver(request());
        assertThat(outcome).isEqualTo(Outcome.PERMANENT_FAILURE);
        assertThat(provider.lastFailureCategory()).isEqualTo(FailureCategory.NO_SUBSCRIPTION);
        verify(jdbc).update(anyString(), (Object) eq("device-token-1"));
    }

    @Test
    void unconfiguredProviderNeverCallsTransport() {
        PushProperties empty = new PushProperties();
        FcmDeliveryProvider unconfigured = new FcmDeliveryProvider(jdbc, empty, new ObjectMapper(), transport);
        assertThat(unconfigured.deliver(request())).isEqualTo(Outcome.PERMANENT_FAILURE);
        assertThat(transport.tokenCalls).isZero();
        assertThat(transport.lastSendUrl).isNull();
    }
}
