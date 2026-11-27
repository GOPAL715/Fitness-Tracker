package com.fittrack.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BiFunction;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Gemini adapter tests. Every credential here is a fake literal; no test contacts Google and no
 * provider body is ever printed. The local JDK HTTP server records the exact wire request.
 */
class GeminiProviderTest {
    private static final String FAKE_KEY = "FAKE-KEY-DO-NOT-USE-1234";
    private static final String SENSITIVE = "SENSITIVE_PROVIDER_DETAIL_SHOULD_NOT_LEAK";
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void foodScanSendsImageInsideContentsAndAuthenticatesWithHeader() throws Exception {
        try (StubServer server = StubServer.success("rice", 120, 0.9)) {
            var provider = new GeminiProvider(FAKE_KEY, "gemini-test", "gemini-test", server.url());
            var result = provider.analyzeFood(new byte[]{1, 2, 3}, "image/jpeg");

            assertEquals(1, server.calls.get());
            assertEquals(FAKE_KEY, server.key.get());
            assertEquals("/models/gemini-test:generateContent", server.paths.get(0));
            JsonNode request = server.bodies.get(0);
            assertEquals("user", request.at("/contents/0/role").asText());
            assertTrue(request.at("/contents/0/parts/0/text").asText().contains("Identify visible food"));
            assertEquals("image/jpeg",
                    request.at("/contents/0/parts/1/inline_data/mime_type").asText());
            assertEquals("AQID", request.at("/contents/0/parts/1/inline_data/data").asText());
            assertEquals("rice", result.items().get(0).name());
            assertEquals("gemini-test", result.model());
        }
    }

    @Test
    void retries503WithBoundedExponentialBackoffThenSucceeds() throws Exception {
        try (StubServer server = new StubServer((call, path) -> call <= 2
                ? Reply.of(503, errorBody(503, "UNAVAILABLE"))
                : Reply.success(foodJson("rice", 120, 0.9)))) {
            List<Long> delays = new ArrayList<>();
            var provider = provider(server, "", 2, 10, 100, delays);

            var result = provider.analyzeFood(new byte[]{1}, "image/jpeg");

            assertEquals(3, server.calls.get());
            assertEquals(List.of(10L, 20L), delays, "backoff doubles and is capped");
            assertEquals("rice", result.items().get(0).name());
        }
    }

    @Test
    void retries429ThenSucceeds() throws Exception {
        try (StubServer server = new StubServer((call, path) -> call == 1
                ? Reply.of(429, errorBody(429, "RESOURCE_EXHAUSTED"))
                : Reply.success(foodJson("apple", 150, 0.8)))) {
            List<Long> delays = new ArrayList<>();
            var provider = provider(server, "", 2, 7, 50, delays);

            var result = provider.analyzeFood(new byte[]{1}, "image/jpeg");

            assertEquals(2, server.calls.get());
            assertEquals(List.of(7L), delays);
            assertEquals("apple", result.items().get(0).name());
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {400, 401, 403, 404})
    void doesNotRetryOrFallBackOnNonTransientErrors(int status) throws Exception {
        try (StubServer server = new StubServer((call, path) -> Reply.of(status, errorBody(status, "INVALID_ARGUMENT")))) {
            List<Long> delays = new ArrayList<>();
            var provider = provider(server, "fallback-model", 3, 10, 100, delays);

            AiProviderException failure = assertThrows(AiProviderException.class,
                    () -> provider.analyzeFood(new byte[]{1}, "image/jpeg"));

            assertEquals(1, server.calls.get(), "no retry for HTTP " + status);
            assertEquals(List.of(), delays);
            assertEquals("/models/primary-model:generateContent", server.paths.get(0),
                    "fallback must never be used for a configuration/request error");
            assertEquals(status == 404 || status == 401 || status == 403
                            ? AiErrorCategory.CONFIGURATION.code()
                            : AiErrorCategory.PROVIDER_REQUEST.code(),
                    failure.category());
            assertSafe(failure.getMessage());
        }
    }

    @Test
    void usesExplicitFallbackOnlyAfterTransientRetriesAreExhausted() throws Exception {
        try (StubServer server = new StubServer((call, path) -> path.contains("fallback-model")
                ? Reply.success(foodJson("banana", 100, 0.7))
                : Reply.of(503, errorBody(503, "UNAVAILABLE")))) {
            List<Long> delays = new ArrayList<>();
            var provider = provider(server, "fallback-model", 2, 10, 100, delays);

            var result = provider.analyzeFood(new byte[]{1}, "image/jpeg");

            assertEquals(4, server.calls.get(), "3 primary attempts then one fallback attempt");
            assertEquals("/models/primary-model:generateContent", server.paths.get(0));
            assertEquals("/models/fallback-model:generateContent", server.paths.get(3));
            assertEquals("fallback-model", result.model(), "metadata must name the model that answered");
            assertEquals("banana", result.items().get(0).name());
            assertEquals(List.of(10L, 20L), delays, "no fallback backoff was needed");
        }
    }

    @Test
    void noImplicitFallbackWhenFallbackIsNotConfigured() throws Exception {
        try (StubServer server = new StubServer((call, path) -> Reply.of(503, errorBody(503, "UNAVAILABLE")))) {
            List<Long> delays = new ArrayList<>();
            var provider = provider(server, "", 1, 5, 5, delays);

            AiProviderException failure = assertThrows(AiProviderException.class,
                    () -> provider.analyzeFood(new byte[]{1}, "image/jpeg"));

            assertEquals(2, server.calls.get());
            assertTrue(server.paths.stream().allMatch(p -> p.contains("primary-model")));
            assertEquals(AiErrorCategory.UNAVAILABLE.code(), failure.category());
        }
    }

    @Test
    void safeErrorMappingNeverExposesKeyOrRawProviderResponse() throws Exception {
        try (StubServer server = new StubServer((call, path) -> Reply.of(400,
                "{\"error\":{\"message\":\"" + SENSITIVE + " " + FAKE_KEY + "\",\"status\":\"BAD_REQUEST\"}}"))) {
            var provider = provider(server, "", 0, 1, 1, new ArrayList<>());

            AiProviderException failure = assertThrows(AiProviderException.class,
                    () -> provider.analyzeFood(new byte[]{1}, "image/jpeg"));

            assertEquals(AiErrorCategory.PROVIDER_REQUEST.code(), failure.category());
            assertSafe(failure.getMessage());
        }
    }

    @Test
    void noFoodDetectedHasItsOwnSafeCategory() throws Exception {
        try (StubServer server = new StubServer((call, path) -> Reply.success("{\"items\":[]}"))) {
            var provider = provider(server, "", 0, 1, 1, new ArrayList<>());

            AiProviderException failure = assertThrows(AiProviderException.class,
                    () -> provider.analyzeFood(new byte[]{1}, "image/jpeg"));

            assertEquals(AiErrorCategory.NO_FOOD.code(), failure.category());
            assertEquals(AiErrorCategory.NO_FOOD.userMessage(), failure.getMessage());
        }
    }

    @Test
    void blankKeyAndBlankModelAreConfigurationErrors() throws Exception {
        try (StubServer server = StubServer.success("rice", 100, 0.9)) {
            AiProviderException missingKey = assertThrows(AiProviderException.class,
                    () -> new GeminiProvider("", "primary-model", "primary-model", server.url())
                            .analyzeFood(new byte[]{1}, "image/jpeg"));
            assertEquals(AiErrorCategory.NOT_CONFIGURED.code(), missingKey.category());
            assertSafe(missingKey.getMessage());
            assertEquals(0, server.calls.get());

            IllegalStateException missingModel = assertThrows(IllegalStateException.class,
                    () -> new GeminiProvider(FAKE_KEY, "  ", "  ", server.url()));
            assertTrue(missingModel.getMessage().contains("AI_MODEL"));
            assertSafe(missingModel.getMessage());
        }
    }

    private static void assertSafe(String message) {
        assertNotNull(message);
        assertFalse(message.contains(FAKE_KEY), "the fake key must never appear in a message");
        assertFalse(message.contains(SENSITIVE), "raw provider text must never appear in a message");
    }

    private GeminiProvider provider(StubServer server, String fallback, int retries,
                                    long baseDelay, long maxDelay, List<Long> delays) {
        return new GeminiProvider(FAKE_KEY, "primary-model", "primary-model", fallback, retries,
                baseDelay, maxDelay, server.url(), delay -> { delays.add(delay); });
    }

    private static String errorBody(int status, String providerStatus) {
        return "{\"error\":{\"code\":" + status + ",\"message\":\"" + SENSITIVE
                + "\",\"status\":\"" + providerStatus + "\"}}";
    }

    private static String foodJson(String name, int grams, double confidence) {
        return "{\"items\":[{\"name\":\"" + name + "\",\"grams\":" + grams
                + ",\"confidence\":" + confidence + "}]}";
    }

    private record Reply(int status, String body) {
        static Reply success(String foodJson) {
            String escaped = foodJson.replace("\\", "\\\\").replace("\"", "\\\"");
            return new Reply(200, "{\"candidates\":[{\"content\":{\"parts\":[{\"text\":\""
                    + escaped + "\"}]}}]}");
        }

        static Reply of(int status, String body) {
            return new Reply(status, body);
        }
    }

    /** Local, deterministic stand-in for the Gemini REST endpoint. */
    private static final class StubServer implements AutoCloseable {
        private static final ObjectMapper SERVER_MAPPER = new ObjectMapper();
        private final HttpServer server;
        final AtomicInteger calls = new AtomicInteger();
        final AtomicReference<String> key = new AtomicReference<>();
        final List<String> paths = Collections.synchronizedList(new ArrayList<>());
        final List<JsonNode> bodies = Collections.synchronizedList(new ArrayList<>());

        StubServer(BiFunction<Integer, String, Reply> responder) throws Exception {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/", exchange -> {
                int call = calls.incrementAndGet();
                key.set(exchange.getRequestHeaders().getFirst("x-goog-api-key"));
                paths.add(exchange.getRequestURI().toString());
                JsonNode request = SERVER_MAPPER.readTree(exchange.getRequestBody().readAllBytes());
                bodies.add(request);
                Reply reply = responder.apply(call, exchange.getRequestURI().toString());
                byte[] bytes = reply.body().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(reply.status(), bytes.length);
                try (var out = exchange.getResponseBody()) { out.write(bytes); }
            });
            server.start();
        }

        static StubServer success(String name, int grams, double confidence) throws Exception {
            return new StubServer((call, path) -> Reply.success(foodJson(name, grams, confidence)));
        }

        String url() {
            return "http://127.0.0.1:" + server.getAddress().getPort();
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }
}
