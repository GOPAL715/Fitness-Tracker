package com.fittrack.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;

/** Native Google Gemini REST adapter for food vision and Coach text generation. */
@Component
@ConditionalOnProperty(name = "app.ai-provider", havingValue = "gemini")
public class GeminiProvider implements AiProvider {
    private final String key;
    private final String visionModel;
    private final String textModel;
    private final RestClient client;
    private final ObjectMapper mapper = new ObjectMapper();

    public GeminiProvider(
            @Value("${app.ai-key:}") String key,
            @Value("${app.ai-vision-model:gemini-2.5-flash}") String visionModel,
            @Value("${app.ai-text-model:gemini-2.5-flash}") String textModel,
            @Value("${app.ai-base-url:https://generativelanguage.googleapis.com/v1beta}") String baseUrl) {
        this.key = key == null ? "" : key;
        this.visionModel = visionModel;
        this.textModel = textModel == null || textModel.isBlank() ? visionModel : textModel;
        this.client = RestClient.builder().baseUrl(baseUrl)
                .requestFactory(new org.springframework.http.client.SimpleClientHttpRequestFactory() {{
                    setConnectTimeout(Duration.ofSeconds(10));
                    setReadTimeout(Duration.ofSeconds(45));
                }}).build();
    }

    @Override
    public FoodAnalysis analyzeFood(byte[] imageBytes, String contentType) {
        if (key.isBlank()) throw new OpenAiProvider.AiUnavailableException("Food scanning is not configured");
        String prompt = "Identify visible food. Return only JSON {items:[{name,grams,confidence}]}. "
                + "Grams must be positive, confidence must be 0..1, and do not return nutrition.";
        Map<String,Object> part = Map.of("inline_data", Map.of(
                "mime_type", contentType,
                "data", Base64.getEncoder().encodeToString(imageBytes)));
        Map<String, Object> request = Map.of("contents", List.of(Map.of("role", "user",
                "parts", List.of(Map.of("text", prompt), part))));
        JsonNode response = generate(visionModel, request, true);
        String text = responseText(response);
        try {
            JsonNode items = mapper.readTree(text).path("items");
            List<FoodItem> foods = new ArrayList<>();
            if (items.isArray()) for (JsonNode item : items) {
                String name=item.path("name").asText("").trim();
                double grams=item.path("grams").asDouble(-1);
                double confidence=item.path("confidence").asDouble(-1);
                if (!name.isBlank() && name.length()<=160 && grams>0 && grams<=5000
                        && confidence>=0 && confidence<=1)
                    foods.add(new FoodItem(name, grams, confidence));
            }
            if (foods.isEmpty()) throw new OpenAiProvider.AiUnavailableException("No food could be identified in the image");
            return new FoodAnalysis(visionModel, foods.stream().limit(12).toList(),
                    usage(response, visionModel));
        } catch (OpenAiProvider.AiUnavailableException e) { throw e; }
        catch (Exception e) { throw new OpenAiProvider.AiUnavailableException("Food analysis returned an invalid response"); }
    }

    @Override
    public String analyzeCoach(String factualContext) {
        return analyzeCoachWithMetadata(factualContext).text();
    }

    @Override
    public CoachAnalysis analyzeCoachWithMetadata(String factualContext) {
        return analyzeCoachMessages(List.of(new CoachMessage("user", factualContext)));
    }

    @Override
    public CoachAnalysis analyzeCoachMessages(List<CoachMessage> messages) {
        if (key.isBlank()) throw new OpenAiProvider.AiUnavailableException("Coach AI is not configured");
        String system = messages.stream().filter(m -> "system".equals(m.role()))
                .map(CoachMessage::content).findFirst().orElse(null);
        List<Map<String,Object>> contents = new ArrayList<>();
        for (CoachMessage m : messages) {
            if (!"system".equals(m.role()))
                contents.add(Map.of("role", "model".equals(m.role()) ? "model" : "user",
                        "parts", List.of(Map.of("text", m.content()))));
        }
        if (contents.isEmpty()) contents.add(Map.of("role", "user",
                "parts", List.of(Map.of("text", ""))));
        Map<String,Object> body = new java.util.LinkedHashMap<>();
        body.put("contents", contents);
        if (system != null && !system.isBlank())
            body.put("system_instruction", Map.of("parts", List.of(Map.of("text", system))));
        body.put("generationConfig", Map.of("temperature", 0, "maxOutputTokens", 800,
                "responseMimeType", "application/json"));
        JsonNode response = generate(textModel, body, false);
        return new CoachAnalysis(textModel, responseText(response), usage(response, textModel));
    }

    private JsonNode generate(String model, Object body, boolean vision) {
        try {
            return client.post().uri("/models/" + model + ":generateContent")
                    .header("x-goog-api-key", key)
                    .contentType(MediaType.APPLICATION_JSON).body(body).retrieve().body(JsonNode.class);
        } catch (RestClientResponseException e) {
            int status=e.getStatusCode().value();
            if (status==401 || status==403) throw new AiProviderException("provider rejected the configured credentials (HTTP " + status + ")", "configuration");
            if (status==429) throw new AiProviderException("provider rate limit reached (HTTP 429)", "provider_rate_limited");
            if (status>=500) throw new AiProviderException("provider returned a server error (HTTP " + status + ")", "provider");
            // Only surface Google's documented status enum, never its free-form message or
            // request body, which may contain sensitive user data.
            String providerStatus = "";
            try {
                String code = mapper.readTree(e.getResponseBodyAsString()).at("/error/status").asText("");
                if (code.matches("[A-Z_]{3,40}")) providerStatus = ", " + code;
            } catch (Exception ignored) {
                // The HTTP status remains enough to distinguish transport and model errors.
            }
            throw new AiProviderException("provider rejected the request (HTTP " + status + providerStatus + ")", "provider_request");
        } catch (AiProviderException e) {
            throw e;
        } catch (Exception e) {
            throw new OpenAiProvider.AiUnavailableException("Gemini provider is unavailable");
        }
    }

    private String responseText(JsonNode response) {
        JsonNode text=response==null?null:response.at("/candidates/0/content/parts/0/text");
        if (text==null || text.isMissingNode() || text.asText().isBlank())
            throw new AiProviderException("provider response contained no content", "malformed");
        String value=text.asText().trim();
        // Gemini can return valid JSON inside a Markdown code fence despite responseMimeType.
        if (value.startsWith("```")) {
            int firstNewline=value.indexOf('\n');
            int lastFence=value.lastIndexOf("```");
            if (firstNewline >= 0 && lastFence > firstNewline)
                value=value.substring(firstNewline + 1, lastFence).trim();
        }
        // Also tolerate a short preamble or trailing text while extracting the JSON object.
        int start=value.indexOf('{');
        int end=value.lastIndexOf('}');
        if (start >= 0 && end > start) value=value.substring(start, end + 1);
        return value;
    }
    private ProviderUsage usage(JsonNode response, String model) {
        JsonNode u=response==null?null:response.path("usageMetadata");
        if (u==null || u.isMissingNode()) return new ProviderUsage("gemini", model, null, null);
        Integer in=u.path("promptTokenCount").isMissingNode()?null:u.path("promptTokenCount").asInt();
        Integer out=u.path("candidatesTokenCount").isMissingNode()?null:u.path("candidatesTokenCount").asInt();
        return new ProviderUsage("gemini", model, in, out);
    }
}
