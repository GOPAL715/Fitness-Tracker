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
            var responseJson = mapper.createObjectNode();
            var item = mapper.createObjectNode();
            item.put("name", "rice");
            item.put("grams", 120);
            item.put("confidence", 0.9);
            var food = mapper.createObjectNode();
            food.set("items", mapper.createArrayNode().add(item));
            var part = mapper.createObjectNode();
            part.put("text", food.toString());
            var candidate = mapper.createObjectNode();
            candidate.set("content", mapper.createObjectNode().set("parts",
                    mapper.createArrayNode().add(part)));
            responseJson.set("candidates", mapper.createArrayNode().add(candidate));
            byte[] response = mapper.writeValueAsBytes(responseJson);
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
