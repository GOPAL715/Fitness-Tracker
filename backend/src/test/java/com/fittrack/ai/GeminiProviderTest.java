package com.fittrack.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class GeminiProviderTest {
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void foodScanSendsImageInsideContentsAndAuthenticatesWithHeader() throws Exception {
        AtomicReference<JsonNode> request = new AtomicReference<>();
        AtomicReference<String> header = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            header.set(exchange.getRequestHeaders().getFirst("x-goog-api-key"));
            path.set(exchange.getRequestURI().toString());
            request.set(mapper.readTree(exchange.getRequestBody()));
            byte[] response = """
                {"candidates":[{"content":{"parts":[{"text":"{\\"items\\":[{\\"name\\":\\"rice\\",\\"grams\\":120,\\"confidence\\":0.9}]}"}]}}],
                 "usageMetadata":{"promptTokenCount":10,"candidatesTokenCount":5}}
                """.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, response.length);
            try (var output = exchange.getResponseBody()) { output.write(response); }
        });
        server.start();
        try {
            var provider = new GeminiProvider("test-key", "gemini-test", "gemini-test",
                    "http://127.0.0.1:" + server.getAddress().getPort());
            var result = provider.analyzeFood(new byte[]{1,2,3}, "image/jpeg");
            assertEquals("test-key", header.get());
            assertEquals("/models/gemini-test:generateContent", path.get());
            assertEquals("user", request.get().at("/contents/0/role").asText());
            assertEquals("image/jpeg", request.get().at("/contents/0/parts/1/inline_data/mime_type").asText());
            assertEquals("AQID", request.get().at("/contents/0/parts/1/inline_data/data").asText());
            assertEquals("rice", result.items().get(0).name());
        } finally { server.stop(0); }
    }
}
