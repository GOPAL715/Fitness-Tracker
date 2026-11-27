package com.fittrack.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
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

/**
 * Native Google Gemini REST adapter for food vision and Coach text generation.
 *
 * <h2>Model selection is configuration, not a constant</h2>
 * The primary model comes from {@code app.ai-vision-model} / {@code app.ai-text-model}, which are
 * populated from {@code AI_MODEL} (or the older {@code AI_VISION_MODEL} / {@code AI_TEXT_MODEL}).
 * A deployment chooses the model its own key can actually call; this class never names a model.
 * An optional {@code AI_FALLBACK_MODEL} is used only after the primary model has exhausted bounded
 * retries for transient 429/503 responses. Configuration errors (400/401/403/404) are never retried
 * and never fall back, so a bad key or retired model fails fast and visibly.
 *
 * <h2>Safe errors</h2>
 * Provider response bodies are never returned or logged. Only the HTTP status and an allow-listed
 * provider status enum are read, and both are translated into a closed set of user-safe messages.
 */
@Component
@ConditionalOnProperty(name = "app.ai-provider", havingValue = "gemini")
public class GeminiProvider implements AiProvider {
    /** Injectable so tests can assert the backoff schedule without waiting in real time. */
    interface Sleeper {
        void sleep(long millis) throws InterruptedException;
    }

    private static final int MAX_RETRIES_CAP = 5;
    private static final long MAX_DELAY_CAP_MS = 10_000L;

    private final String key;
    private final String visionModel;
    private final String textModel;
    private final String fallbackModel;
    private final int maxRetries;
    private final long baseDelayMs;
    private final long maxDelayMs;
    private final Sleeper sleeper;
    private final RestClient client;
    private final ObjectMapper mapper = new ObjectMapper();

    /**
     * Spring entry point. Every operationally useful knob is a property backed by an environment
     * variable; no model id or credential is hard-coded here.
     */
    @Autowired
    public GeminiProvider(
            @Value("${app.ai-key:}") String key,
            @Value("${app.ai-vision-model:}") String visionModel,
            @Value("${app.ai-text-model:}") String textModel,
            @Value("${app.ai-fallback-model:}") String fallbackModel,
            @Value("${app.ai-max-retries:2}") int maxRetries,
            @Value("${app.ai-retry-delay-ms:500}") long baseDelayMs,
            @Value("${app.ai-retry-max-delay-ms:4000}") long maxDelayMs,
            @Value("${app.gemini-base-url:${app.ai-base-url:https://generativelanguage.googleapis.com/v1beta}}")
            String baseUrl) {
        this(key, visionModel, textModel, fallbackModel, maxRetries, baseDelayMs, maxDelayMs,
                baseUrl, Thread::sleep);
    }

    /** Kept for existing callers and tests that only need the four original arguments. */
    public GeminiProvider(String key, String visionModel, String textModel, String baseUrl) {
        this(key, visionModel, textModel, "", 2, 500, 4_000, baseUrl, Thread::sleep);
    }

    /** Fully explicit constructor, package-private for deterministic retry tests. */
    GeminiProvider(String key, String visionModel, String textModel, String fallbackModel,
                   int maxRetries, long baseDelayMs, long maxDelayMs, String baseUrl, Sleeper sleeper) {
        this.key = key == null ? "" : key;
        this.visionModel = requireModel(visionModel, "app.ai-vision-model / AI_MODEL");
        this.textModel = requireModel(
                textModel == null || textModel.isBlank() ? visionModel : textModel,
                "app.ai-text-model / AI_MODEL");
        String candidateFallback = fallbackModel == null ? "" : fallbackModel.trim();
        this.fallbackModel = candidateFallback.isEmpty()
                || candidateFallback.equals(this.visionModel)
                || candidateFallback.equals(this.textModel) ? "" : candidateFallback;
        this.maxRetries = Math.max(0, Math.min(MAX_RETRIES_CAP, maxRetries));
        this.baseDelayMs = Math.max(0L, Math.min(MAX_DELAY_CAP_MS, baseDelayMs));
        this.maxDelayMs = Math.max(this.baseDelayMs, Math.min(MAX_DELAY_CAP_MS, maxDelayMs));
        this.sleeper = sleeper == null ? Thread::sleep : sleeper;
        this.client = RestClient.builder().baseUrl(baseUrl)
                .requestFactory(new org.springframework.http.client.SimpleClientHttpRequestFactory() {{
                    setConnectTimeout(Duration.ofSeconds(10));
                    setReadTimeout(Duration.ofSeconds(45));
                }}).build();
    }

    private static String requireModel(String value, String property) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("No Gemini model configured. Set " + property
                    + " to a model available to your key (for example a current Gemini flash model id).");
        }
        return value.trim();
    }

    @Override
    public FoodAnalysis analyzeFood(byte[] imageBytes, String contentType) {
        if (key.isBlank()) throw new AiProviderException(AiErrorCategory.NOT_CONFIGURED);
        String prompt = "Identify visible food. Return only JSON {items:[{name,grams,confidence}]}. "
                + "Grams must be positive, confidence must be 0..1, and do not return nutrition.";
        Map<String, Object> part = Map.of("inline_data", Map.of(
                "mime_type", contentType,
                "data", Base64.getEncoder().encodeToString(imageBytes)));
        Map<String, Object> request = Map.of("contents", List.of(Map.of("role", "user",
                "parts", List.of(Map.of("text", prompt), part))));
        GenerationResult generated = generate(visionModel, request);
        String text = responseText(generated.body());
        try {
            JsonNode items = mapper.readTree(text).path("items");
            List<FoodItem> foods = new ArrayList<>();
            if (items.isArray()) for (JsonNode item : items) {
                String name = item.path("name").asText("").trim();
                double grams = item.path("grams").asDouble(-1);
                double confidence = item.path("confidence").asDouble(-1);
                if (!name.isBlank() && name.length() <= 160 && grams > 0 && grams <= 5000
                        && confidence >= 0 && confidence <= 1)
                    foods.add(new FoodItem(name, grams, confidence));
            }
            if (foods.isEmpty()) throw new AiProviderException(AiErrorCategory.NO_FOOD);
            return new FoodAnalysis(generated.model(), foods.stream().limit(12).toList(),
                    usage(generated.body(), generated.model()));
        } catch (AiProviderException e) {
            throw e;
        } catch (Exception e) {
            throw new AiProviderException(AiErrorCategory.MALFORMED);
        }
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
        if (key.isBlank()) throw new AiProviderException(AiErrorCategory.NOT_CONFIGURED);
        String system = messages.stream().filter(m -> "system".equals(m.role()))
                .map(CoachMessage::content).findFirst().orElse(null);
        List<Map<String, Object>> contents = new ArrayList<>();
        for (CoachMessage m : messages) {
            if (!"system".equals(m.role()))
                contents.add(Map.of("role", "model".equals(m.role()) ? "model" : "user",
                        "parts", List.of(Map.of("text", m.content()))));
        }
        if (contents.isEmpty()) contents.add(Map.of("role", "user",
                "parts", List.of(Map.of("text", ""))));
        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("contents", contents);
        if (system != null && !system.isBlank())
            body.put("system_instruction", Map.of("parts", List.of(Map.of("text", system))));
        body.put("generationConfig", Map.of("temperature", 0, "maxOutputTokens", 800,
                "responseMimeType", "application/json"));
        GenerationResult generated = generate(textModel, body);
        return new CoachAnalysis(generated.model(), responseText(generated.body()),
                usage(generated.body(), generated.model()));
    }

    /**
     * Calls the primary model, retrying only transient 429/503 with capped exponential backoff, and
     * tries the explicitly configured fallback model only after those retries are exhausted.
     */
    /** The body plus the model that actually answered, so metadata stays truthful on fallback. */
    private record GenerationResult(JsonNode body, String model) { }

    private GenerationResult generate(String model, Object body) {
        List<String> models = new ArrayList<>(2);
        models.add(model);
        if (!fallbackModel.isEmpty() && !fallbackModel.equals(model)) models.add(fallbackModel);

        AiProviderException transientFailure = null;
        for (String currentModel : models) {
            for (int attempt = 0; attempt <= maxRetries; attempt++) {
                try {
                    return new GenerationResult(call(currentModel, body), currentModel);
                } catch (RestClientResponseException e) {
                    int status = e.getStatusCode().value();
                    AiProviderException mapped = mapHttpError(status, e);
                    if (!isTransient(status)) throw mapped;
                    transientFailure = mapped;
                    if (attempt == maxRetries) break;
                    try {
                        sleeper.sleep(backoffMillis(attempt));
                    } catch (InterruptedException interrupted) {
                        Thread.currentThread().interrupt();
                        throw new AiProviderException(AiErrorCategory.UNAVAILABLE);
                    }
                } catch (AiProviderException e) {
                    throw e;
                } catch (Exception e) {
                    // Transport failures are transient but are not retried: a mis-typed base URL is a
                    // configuration fault, and retrying it cannot help. The message is ours, not the
                    // exception's, so no host, header or credential can leak.
                    throw new AiProviderException(AiErrorCategory.UNAVAILABLE);
                }
            }
        }
        throw transientFailure == null
                ? new AiProviderException(AiErrorCategory.UNAVAILABLE) : transientFailure;
    }

    private JsonNode call(String model, Object body) {
        return client.post().uri("/models/" + model + ":generateContent")
                .header("x-goog-api-key", key)
                .contentType(MediaType.APPLICATION_JSON).body(body).retrieve().body(JsonNode.class);
    }

    private static boolean isTransient(int status) {
        return status == 429 || status == 503;
    }

    /** First retry waits {@code base}, the next {@code 2*base}, capped at {@code maxDelayMs}. */
    private long backoffMillis(int attempt) {
        long delay = baseDelayMs;
        for (int i = 0; i < attempt && delay < maxDelayMs; i++) {
            delay = Math.min(maxDelayMs, delay * 2);
        }
        return Math.min(maxDelayMs, delay);
    }

    private AiProviderException mapHttpError(int status, RestClientResponseException e) {
        if (status == 400 || status == 404) {
            // 404 is an unavailable/retired model, never a bad photo; both are configuration faults
            // when they come from a configured model and must not be retried or silently replaced.
            AiErrorCategory category = status == 404 ? AiErrorCategory.CONFIGURATION
                    : AiErrorCategory.PROVIDER_REQUEST;
            return new AiProviderException(category, category.userMessage() + " (HTTP " + status + ")");
        }
        if (status == 401 || status == 403)
            return new AiProviderException(AiErrorCategory.CONFIGURATION,
                    AiErrorCategory.CONFIGURATION.userMessage() + " (HTTP " + status + ")");
        if (status == 429)
            return new AiProviderException(AiErrorCategory.RATE_LIMITED,
                    AiErrorCategory.RATE_LIMITED.userMessage() + " (HTTP 429)");
        if (status == 503)
            return new AiProviderException(AiErrorCategory.UNAVAILABLE,
                    AiErrorCategory.UNAVAILABLE.userMessage() + " (HTTP 503)");
        if (status >= 500)
            return new AiProviderException(AiErrorCategory.UNAVAILABLE,
                    AiErrorCategory.UNAVAILABLE.userMessage() + " (HTTP " + status + ")");

        // Only a documented, upper-case provider status enum is read from the body. Free-form
        // messages and details are ignored: they may echo request data or otherwise be unsafe.
        String providerStatus = "";
        try {
            String code = mapper.readTree(e.getResponseBodyAsString()).at("/error/status").asText("");
            if (code.matches("[A-Z_]{3,40}")) providerStatus = ", status=" + code;
        } catch (Exception ignored) {
            // The HTTP status alone is sufficient for a safe, actionable error.
        }
        return new AiProviderException(AiErrorCategory.PROVIDER_REQUEST,
                AiErrorCategory.PROVIDER_REQUEST.userMessage() + " (HTTP " + status + providerStatus + ")");
    }

    private String responseText(JsonNode response) {
        JsonNode text = response == null ? null : response.at("/candidates/0/content/parts/0/text");
        if (text == null || text.isMissingNode() || text.asText().isBlank())
            throw new AiProviderException(AiErrorCategory.MALFORMED);
        String value = text.asText().trim();
        // Gemini can return valid JSON inside a Markdown code fence despite responseMimeType.
        if (value.startsWith("```")) {
            int firstNewline = value.indexOf('\n');
            int lastFence = value.lastIndexOf("```");
            if (firstNewline >= 0 && lastFence > firstNewline)
                value = value.substring(firstNewline + 1, lastFence).trim();
        }
        // Also tolerate a short preamble or trailing text while extracting the JSON object.
        int start = value.indexOf('{');
        int end = value.lastIndexOf('}');
        if (start >= 0 && end > start) value = value.substring(start, end + 1);
        return value;
    }

    private ProviderUsage usage(JsonNode response, String model) {
        JsonNode u = response == null ? null : response.path("usageMetadata");
        if (u == null || u.isMissingNode()) return new ProviderUsage("gemini", model, null, null);
        Integer in = u.path("promptTokenCount").isMissingNode() ? null : u.path("promptTokenCount").asInt();
        Integer out = u.path("candidatesTokenCount").isMissingNode() ? null : u.path("candidatesTokenCount").asInt();
        return new ProviderUsage("gemini", model, in, out);
    }
}
