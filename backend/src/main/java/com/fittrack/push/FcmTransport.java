package com.fittrack.push;

import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;

/**
 * Minimal HTTP seam for Firebase Cloud Messaging calls. The provider talks only to
 * this interface, so tests can script FCM responses (accepted, UNREGISTERED, 5xx)
 * without a Firebase project — the same fake-at-the-boundary pattern the Fitbit and
 * billing HTTP clients use.
 */
public interface FcmTransport {

    record Response(int status, String body) {
    }

    Response post(String url, Map<String, String> headers, String body);

    /** Real transport over java.net.http. Network failure is status -1 (temporary). */
    @Component
    class Http implements FcmTransport {
        private final HttpClient client = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10)).build();

        @Override
        public Response post(String url, Map<String, String> headers, String body) {
            try {
                HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(url))
                        .timeout(Duration.ofSeconds(15))
                        .POST(HttpRequest.BodyPublishers.ofString(body));
                headers.forEach(builder::header);
                HttpResponse<String> response = client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
                return new Response(response.statusCode(), response.body() == null ? "" : response.body());
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return new Response(-1, "");
            } catch (Exception e) {
                return new Response(-1, "");
            }
        }
    }
}
