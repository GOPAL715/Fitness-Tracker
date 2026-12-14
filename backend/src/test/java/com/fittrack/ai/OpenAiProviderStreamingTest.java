package com.fittrack.ai;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * OpenAI-compatible token streaming: SSE delta lines are pushed to the consumer as
 * they arrive, the assembled text and usage are returned at the end, and HTTP errors
 * categorise exactly like the non-streaming path.
 */
class OpenAiProviderStreamingTest {

    private HttpServer server;
    private volatile int responseStatus = 200;
    private volatile String requestBody = "";

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/chat/completions", exchange -> {
            requestBody = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            if (responseStatus != 200) {
                byte[] body = "{\"error\":\"nope\"}".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(responseStatus, body.length);
                try (OutputStream out = exchange.getResponseBody()) { out.write(body); }
                return;
            }
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            exchange.sendResponseHeaders(200, 0);
            String[] chunks = {
                    "{\"choices\":[{\"delta\":{\"content\":\"Hel\"}}]}",
                    "{\"choices\":[{\"delta\":{\"content\":\"lo\"}}]}",
                    "{\"choices\":[{\"delta\":{}}],\"usage\":{\"prompt_tokens\":11,\"completion_tokens\":7}}",
            };
            try (OutputStream out = exchange.getResponseBody()) {
                for (String chunk : chunks) {
                    out.write(("data: " + chunk + "\n\n").getBytes(StandardCharsets.UTF_8));
                    out.flush();
                    try { Thread.sleep(30); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); break; }
                }
                out.write("data: [DONE]\n\n".getBytes(StandardCharsets.UTF_8));
                out.flush();
            }
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private OpenAiProvider provider() {
        return OpenAiProvider.forBaseUrl("http://127.0.0.1:" + server.getAddress().getPort(), 10_000);
    }

    @Test
    @DisplayName("deltas stream to the consumer in order and usage is captured")
    void streamsDeltasAndUsage() {
        List<String> deltas = new ArrayList<>();
        AiProvider.CoachAnalysis result = provider().streamCoachMessages(
                List.of(new AiProvider.CoachMessage("system", "instructions")), deltas::add);
        assertThat(deltas).containsExactly("Hel", "lo");
        assertThat(result.text()).isEqualTo("Hello");
        assertThat(result.usage().inputTokens()).isEqualTo(11);
        assertThat(result.usage().outputTokens()).isEqualTo(7);
        assertThat(requestBody).contains("\"stream\":true");
    }

    @Test
    @DisplayName("a 401 from the provider categorises as configuration, like the classic path")
    void authErrorCategorises() {
        responseStatus = 401;
        assertThatThrownBy(() -> provider().streamCoachMessages(
                List.of(new AiProvider.CoachMessage("system", "instructions")), delta -> { }))
                .isInstanceOfSatisfying(AiProviderException.class,
                        e -> assertThat(e.category()).isEqualTo("configuration"));
    }
}
