package com.fittrack.coach;

import com.fittrack.ai.AiProvider;
import com.fittrack.ai.AiProviderException;
import com.fittrack.ai.AiUsageService;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fittrack.app.IdempotencyService;
import com.fittrack.coach.CoachDtos.CoachInsightPayload;
import com.fittrack.coach.CoachDtos.CoachInsightRequest;
import com.fittrack.coach.CoachDtos.CoachInsightResponse;
import com.fittrack.coach.CoachDtos.CreateConversationRequest;
import com.fittrack.coach.CoachDtos.MemoryRequest;
import com.fittrack.coach.CoachDtos.SendMessageRequest;
import jakarta.validation.Valid;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * Phase 9 AI Coach.
 *
 * <p>The original endpoint is one request, one response, nothing persisted. The conversation
 * endpoints (V28) reuse the same provider, quota and parser machinery over persisted threads and
 * user-authored memory notes; a turn is recorded only after the provider answer validates.
 *
 * <p>Ownership is resolved exclusively from the authenticated principal. The request body has no
 * {@code user_id} field and none is read, so a caller cannot widen their own visibility by posting
 * one.
 */
@RestController
@RequestMapping("/api/v1/coach")
public class CoachController {

    /**
     * One feature key for every Coach request.
     *
     * <p>The AI quota is keyed by feature, so giving each Coach operation its own key would grant
     * each one a fresh per-minute and per-day budget. A single {@code coach} key keeps the
     * effective ceiling fixed however the endpoint is later subdivided.
     */
    private static final String FEATURE = "coach";

    /** A replayed idempotency key is refused rather than silently re-billed. */
    static final String REPLAY_CODE = "coach_request_already_processed";

    private final CoachContextService contextService;
    private final CoachPromptBuilder prompts;
    private final CoachInsightParser parser;
    private final AiProvider provider;
    private final AiUsageService usage;
    private final IdempotencyService idempotency;
    private final com.fittrack.billing.EntitlementService entitlements;
    private final CoachConversationService conversations;
    private final CoachAdaptationService adaptations;
    private final ObjectMapper mapper;

    /** Streaming runs on virtual threads: each request mostly waits on the provider. */
    private final ExecutorService streamExecutor = Executors.newVirtualThreadPerTaskExecutor();
    private final ScheduledExecutorService streamScheduler = Executors.newSingleThreadScheduledExecutor();

    public CoachController(CoachContextService contextService, CoachPromptBuilder prompts,
            CoachInsightParser parser, AiProvider provider, AiUsageService usage,
            IdempotencyService idempotency, com.fittrack.billing.EntitlementService entitlements,
            CoachConversationService conversations, CoachAdaptationService adaptations,
            ObjectMapper mapper) {
        this.contextService = contextService;
        this.prompts = prompts;
        this.parser = parser;
        this.provider = provider;
        this.usage = usage;
        this.idempotency = idempotency;
        this.entitlements = entitlements;
        this.conversations = conversations;
        this.adaptations = adaptations;
        this.mapper = mapper;
    }

    @PostMapping("/insights")
    public CoachInsightResponse insights(@Valid @RequestBody(required = false) CoachInsightRequest request,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @AuthenticationPrincipal String principal) {
        UUID user = owner(principal);
        CoachInsightRequest body = request == null ? new CoachInsightRequest(null, null) : request;
        return runInsights(principal, user, body, key, null);
    }

    /**
     * Streaming twin of {@link #insights}: same validation, quota, idempotency and safety
     * enforcement, delivered as server-sent events ({@code started} → {@code working}
     * heartbeats → {@code result} with the identical payload, or {@code error}). The
     * provider itself is not token-streamed — its contract returns a validated whole —
     * so what streams is the request lifecycle: the client can show honest progress
     * instead of a spinner that looks dead.
     */
    @PostMapping(value = "/insights/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter insightsStream(@Valid @RequestBody(required = false) CoachInsightRequest request,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @AuthenticationPrincipal String principal) {
        UUID user = owner(principal);
        CoachInsightRequest body = request == null ? new CoachInsightRequest(null, null) : request;
        return streaming(delta -> runInsights(principal, user, body, key, delta));
    }

    /** Classic endpoints pass a null sink (whole-response call); stream endpoints stream deltas. */
    private AiProvider.CoachAnalysis callCoach(List<AiProvider.CoachMessage> messages, Consumer<String> deltaSink) {
        return deltaSink == null
                ? provider.analyzeCoachMessages(messages)
                : provider.streamCoachMessages(messages, deltaSink);
    }

    private CoachInsightResponse runInsights(String principal, UUID user, CoachInsightRequest body, String key,
                                             Consumer<String> deltaSink) {

        // A blank-but-present question is a client error, not an empty question. Silently treating
        // it as "no question" would hide a frontend bug.
        if (body.question() != null && body.question().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "question must not be blank");
        }
        int window = body.window();
        if (!CoachDtos.ALLOWED_WINDOW_DAYS.contains(window)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "window_days must be 7, 30 or 90");
        }
        entitlements.assertCoachAllowed(user);

        // Replay protection. The key is claimed atomically, so two concurrent duplicates cannot both
        // reach the provider: exactly one insert wins the row and the loser is refused even while
        // the winner is still in flight. A read-then-write would not be safe here, because the
        // ledger's record path resolves a conflict silently rather than reporting it.
        //
        // The previous answer is deliberately not reconstructed. Coach output is generated text with
        // no persisted form, and storing it to enable replay would mean persisting a response body,
        // which Phase 9 explicitly rules out.
        if (key != null && !key.isBlank() && !idempotency.claim(user, key, FEATURE)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, REPLAY_CODE);
        }

        String contextJson = contextService.buildContextJson(user, window);
        List<AiProvider.CoachMessage> messages = prompts.build(body.askedQuestion(), contextJson)
                .stream()
                .map(m -> new AiProvider.CoachMessage(m.role(), m.content()))
                .toList();

        // AiUsageService takes the principal as issued, and resolves the owner itself.
        AiUsageService.Attempt attempt;
        try {
            attempt = usage.start(principal, FEATURE);
        } catch (AiUsageService.QuotaExceededException e) {
            usage.quotaRejected(principal, FEATURE, "quota");
            // Rethrown rather than converted. A quota refusal must keep its own
            // "ai_quota_exceeded" code, so it stays distinguishable from a transport rate limit,
            // which is a different layer with a different remedy.
            throw e;
        }

        try {
            AiProvider.CoachAnalysis result = callCoach(messages, deltaSink);
            CoachInsightPayload payload = CoachOutputSafety.enforce(parser.parse(result.text()));
            usage.success(attempt, result.usage(), result.model());
            return CoachInsightResponse.from(payload, result.model(), requestId());
        } catch (CoachInsightParser.InvalidCoachResponseException e) {
            // The provider answered, but not with something usable. It is accounted as a failure
            // with a malformed category, and the raw payload is never surfaced.
            usage.failure(attempt, new AiProviderException("provider response failed validation", "malformed"), null);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "AI provider unavailable");
        } catch (RuntimeException e) {
            usage.failure(attempt, e, null);
            throw e;
        }
    }

    // ------------------------------------------------------------ adaptive targets (V36)

    /**
     * Current targets, the pending proposal and recent decisions.
     *
     * <p>No AI call and no quota: the review is deterministic and belongs to the user. It is still
     * behind authentication because every value is owner-scoped.
     */
    @GetMapping("/adaptations")
    public Map<String, Object> adaptationOverview(@AuthenticationPrincipal String principal) {
        return adaptations.overview(owner(principal));
    }

    /** Reviews the last 28 days and returns the pending proposal, or an honest "nothing to change". */
    @PostMapping("/adaptations/evaluate")
    public Map<String, Object> evaluateAdaptations(@AuthenticationPrincipal String principal) {
        return adaptations.evaluate(owner(principal));
    }

    /** Applies every change in the proposal, atomically, to the owner's profile targets. */
    @PostMapping("/adaptations/{id}/apply")
    public Map<String, Object> applyAdaptation(@PathVariable UUID id,
                                               @AuthenticationPrincipal String principal) {
        return adaptations.apply(owner(principal), id);
    }

    @PostMapping("/adaptations/{id}/dismiss")
    public Map<String, Object> dismissAdaptation(@PathVariable UUID id,
                                                 @AuthenticationPrincipal String principal) {
        return adaptations.dismiss(owner(principal), id);
    }

    // ------------------------------------------------------------ conversations & memory (V28)

    @GetMapping("/conversations")
    public List<Map<String, Object>> listConversations(@AuthenticationPrincipal String principal) {
        return conversations.listConversations(owner(principal));
    }

    @PostMapping("/conversations")
    public Map<String, Object> createConversation(
            @RequestBody(required = false) CreateConversationRequest body,
            @AuthenticationPrincipal String principal) {
        return conversations.createConversation(owner(principal), body == null ? null : body.title());
    }

    @GetMapping("/conversations/{id}")
    public Map<String, Object> getConversation(@PathVariable UUID id,
                                               @AuthenticationPrincipal String principal) {
        return conversations.getConversation(owner(principal), id);
    }

    @DeleteMapping("/conversations/{id}")
    public Map<String, Object> deleteConversation(@PathVariable UUID id,
                                                  @AuthenticationPrincipal String principal) {
        return conversations.deleteConversation(owner(principal), id);
    }

    /**
     * One chat turn. The user turn is persisted first (idempotency-keyed), then the provider is
     * called with the enriched context (training facts + memory lines + recent history, all inside
     * the fenced CONTEXT block). The assistant turn is persisted only after its payload validates;
     * a provider failure leaves the user turn in place so the same key can resume the exchange.
     */
    @PostMapping("/conversations/{id}/messages")
    public Map<String, Object> sendMessage(@PathVariable UUID id,
                                           @Valid @RequestBody SendMessageRequest body,
                                           @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                           @AuthenticationPrincipal String principal) {
        return runChatTurn(owner(principal), principal, id, body, key, null);
    }

    /**
     * Streaming twin of {@link #sendMessage}: identical persist-first, idempotent,
     * safety-checked turn, delivered as SSE ({@code started} → {@code working} →
     * {@code result} with the identical payload, or {@code error}). Because the user
     * turn is persisted before the provider call, a client that loses the stream and
     * retries with the same idempotency key resumes via the classic endpoint's replay
     * path instead of double-sending.
     */
    @PostMapping(value = "/conversations/{id}/messages/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter sendMessageStream(@PathVariable UUID id,
                                        @Valid @RequestBody SendMessageRequest body,
                                        @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                        @AuthenticationPrincipal String principal) {
        UUID user = owner(principal);
        return streaming(delta -> runChatTurn(user, principal, id, body, key, delta));
    }

    private Map<String, Object> runChatTurn(UUID user, String principal, UUID id,
                                            SendMessageRequest body, String key, Consumer<String> deltaSink) {
        int window = body.window();
        if (!CoachDtos.ALLOWED_WINDOW_DAYS.contains(window)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "window_days must be 7, 30 or 90");
        }
        entitlements.assertCoachAllowed(user);

        Map<String, Object> begin = conversations.beginExchange(user, id, body.content().trim(), key);
        if (Boolean.TRUE.equals(begin.get("replay"))) {
            Map<String, Object> replay = new LinkedHashMap<>();
            replay.put("conversation_id", id);
            replay.put("replay", true);
            replay.put("assistant_message", begin.get("assistant_message"));
            return replay;
        }

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> history = (List<Map<String, Object>>) begin.get("history");
        String contextJson = enrichedContext(user, window, history);
        List<AiProvider.CoachMessage> messages = prompts.build(body.content().trim(), contextJson)
                .stream()
                .map(m -> new AiProvider.CoachMessage(m.role(), m.content()))
                .toList();

        AiUsageService.Attempt attempt;
        try {
            attempt = usage.start(principal, FEATURE);
        } catch (AiUsageService.QuotaExceededException e) {
            usage.quotaRejected(principal, FEATURE, "quota");
            throw e;
        }

        try {
            AiProvider.CoachAnalysis result = callCoach(messages, deltaSink);
            CoachInsightPayload payload = CoachOutputSafety.enforce(parser.parse(result.text()));
            usage.success(attempt, result.usage(), result.model());
            Map<String, Object> insight = new LinkedHashMap<>();
            insight.put("summary", payload.summary());
            insight.put("observations", payload.observations());
            insight.put("recommendations", payload.recommendations());
            insight.put("next_actions", payload.nextActions());
            insight.put("warnings", payload.warnings());
            if (payload.proposedPlan() != null) {
                Map<String, Object> plan = new LinkedHashMap<>();
                plan.put("title", payload.proposedPlan().title());
                List<Map<String, Object>> exercises = new java.util.ArrayList<>();
                for (CoachDtos.ProposedExercise ex : payload.proposedPlan().exercises()) {
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("name", ex.name());
                    item.put("sets", ex.sets());
                    item.put("reps", ex.reps());
                    item.put("weight", ex.weight());
                    exercises.add(item);
                }
                plan.put("exercises", exercises);
                insight.put("proposed_plan", plan);
            }
            insight.put("model", result.model());
            insight.put("request_id", requestId());
            Map<String, Object> assistant = conversations.completeExchange(
                    user, id, payload.summary(), insight, result.model(), key);
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("conversation_id", id);
            out.put("replay", false);
            out.put("user_message", begin.get("user_message"));
            out.put("assistant_message", assistant);
            return out;
        } catch (CoachInsightParser.InvalidCoachResponseException e) {
            usage.failure(attempt, new AiProviderException("provider response failed validation", "malformed"), null);
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "AI provider unavailable");
        } catch (RuntimeException e) {
            usage.failure(attempt, e, null);
            throw e;
        }
    }

    /**
     * Safety hold-back for streamed tokens. Raw provider deltas must never reach the
     * client before the output-safety check has passed on the complete text — a
     * diagnosis/dosage phrase streamed verbatim would defeat the withholding the
     * classic path guarantees. Deltas are therefore buffered and released only up to
     * a 200-char hold-back window (every lexicon pattern is bounded well under that),
     * and only while the accumulated text is still violation-free; a violation
     * suppresses all further tokens, and the final result event carries the safe
     * replacement payload as usual. {@link #flush()} releases the tail after the
     * complete text has been returned by the work (the caller still runs the full
     * parser+safety enforcement on it before the result event).
     */
    private final class TokenHoldbackSink implements Consumer<String> {
        private static final int HOLD_BACK = 200;

        private final SseEmitter emitter;
        private final Object sendLock;
        private final AtomicBoolean done;
        private final StringBuilder accumulated = new StringBuilder();
        private int emitted = 0;
        private boolean suppressed = false;

        TokenHoldbackSink(SseEmitter emitter, Object sendLock, AtomicBoolean done) {
            this.emitter = emitter;
            this.sendLock = sendLock;
            this.done = done;
        }

        @Override
        public void accept(String delta) {
            if (suppressed || delta == null || delta.isEmpty() || done.get()) return;
            accumulated.append(delta);
            String soFar = accumulated.toString();
            if (CoachOutputSafety.violationCategory(soFar).isPresent()) {
                suppressed = true;
                return;
            }
            int safeUpto = Math.max(emitted, soFar.length() - HOLD_BACK);
            emitRange(emitted, safeUpto);
            emitted = safeUpto;
        }

        void flush() {
            if (suppressed || emitted >= accumulated.length()) return;
            String soFar = accumulated.toString();
            if (CoachOutputSafety.violationCategory(soFar).isPresent()) {
                suppressed = true;
                return;
            }
            emitRange(emitted, soFar.length());
            emitted = soFar.length();
        }

        private void emitRange(int from, int to) {
            if (to <= from) return;
            synchronized (sendLock) {
                try {
                    emitter.send(SseEmitter.event().name("token")
                            .data(mapper.writeValueAsString(Map.of("delta", accumulated.substring(from, to)))));
                } catch (Exception e) {
                    done.set(true);
                }
            }
        }
    }

    /**
     * Runs {@code work} on a virtual thread and streams its outcome as SSE:
     * {@code started}, periodic {@code working} heartbeats, {@code token} events as the
     * provider streams (the delta sink passed to {@code work}), then exactly one of
     * {@code result} (the same JSON the classic endpoint returns) or {@code error}
     * ({@code {status, message}} mirroring the classic error contract). The emitter
     * completes normally after an error event so clients can read the failure body
     * instead of a dropped connection. All sends are serialized on one lock: the
     * heartbeat, token and terminal sends race on different threads.
     */
    private SseEmitter streaming(Function<Consumer<String>, Object> work) {
        SseEmitter emitter = new SseEmitter(180_000L);
        AtomicBoolean done = new AtomicBoolean(false);
        Object sendLock = new Object();
        ScheduledFuture<?> heartbeat = streamScheduler.scheduleAtFixedRate(() -> {
            if (done.get()) return;
            synchronized (sendLock) {
                try {
                    emitter.send(SseEmitter.event().name("working").data(Map.of("status", "working")));
                } catch (Exception e) {
                    done.set(true);
                }
            }
        }, 10, 10, TimeUnit.SECONDS);
        emitter.onCompletion(() -> done.set(true));
        emitter.onTimeout(() -> done.set(true));
        Consumer<String> deltaSink = new TokenHoldbackSink(emitter, sendLock, done);
        streamExecutor.execute(() -> {
            synchronized (sendLock) {
                try {
                    emitter.send(SseEmitter.event().name("started").data(Map.of("status", "started")));
                } catch (Exception ignored) {
                    done.set(true);
                }
            }
            try {
                Object result = work.apply(deltaSink);
                ((TokenHoldbackSink) deltaSink).flush();
                done.set(true);
                heartbeat.cancel(false);
                synchronized (sendLock) {
                    emitter.send(SseEmitter.event().name("result").data(mapper.writeValueAsString(result)));
                }
                emitter.complete();
            } catch (Exception e) {
                done.set(true);
                heartbeat.cancel(false);
                Throwable cause = e;
                while (cause instanceof CompletionException && cause.getCause() != null) {
                    cause = cause.getCause();
                }
                int status = 502;
                String message = "AI provider unavailable";
                if (cause instanceof ResponseStatusException rse) {
                    status = rse.getStatusCode().value();
                    message = rse.getReason() != null ? rse.getReason() : "Request failed";
                } else if (cause instanceof AiUsageService.QuotaExceededException) {
                    status = 429;
                    message = "AI request limit exceeded";
                }
                try {
                    synchronized (sendLock) {
                        emitter.send(SseEmitter.event().name("error")
                                .data(mapper.writeValueAsString(Map.of("status", status, "message", message))));
                    }
                } catch (Exception ignored) {
                    // Client already gone; completing below is harmless.
                }
                emitter.complete();
            }
        });
        return emitter;
    }

    /**
     * Base training context plus memory lines and recent turns. History is shed oldest-first
     * until the enriched payload fits the ceiling, so a long thread can never silently become
     * an unbounded cost.
     */
    private String enrichedContext(UUID user, int window, List<Map<String, Object>> history) {
        try {
            Map<String, Object> context = mapper.readValue(
                    contextService.buildContextJson(user, window), new TypeReference<LinkedHashMap<String, Object>>() {});
            context.put("coach_memories", conversations.memoryLines(user));
            List<Map<String, Object>> turns = new ArrayList<>(history);
            String json = mapper.writeValueAsString(enriched(context, turns));
            while (json.length() > 32_000 && !turns.isEmpty()) {
                turns.remove(0);
                json = mapper.writeValueAsString(enriched(context, turns));
            }
            return json;
        } catch (ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            throw new IllegalStateException("coach context enrichment failed", e);
        }
    }

    private Map<String, Object> enriched(Map<String, Object> context, List<Map<String, Object>> turns) {
        Map<String, Object> copy = new LinkedHashMap<>(context);
        copy.put("conversation_history", turns);
        return copy;
    }

    /** Applies a pending proposal as a workout template. Nothing is created without this call. */
    @PostMapping("/conversations/{id}/messages/{messageId}/proposal/confirm")
    public Map<String, Object> confirmProposal(@PathVariable UUID id, @PathVariable UUID messageId,
                                               @AuthenticationPrincipal String principal) {
        return conversations.confirmProposal(owner(principal), id, messageId);
    }

    @PostMapping("/conversations/{id}/messages/{messageId}/proposal/dismiss")
    public Map<String, Object> dismissProposal(@PathVariable UUID id, @PathVariable UUID messageId,
                                               @AuthenticationPrincipal String principal) {
        return conversations.dismissProposal(owner(principal), id, messageId);
    }

    @GetMapping("/memories")
    public List<Map<String, Object>> listMemories(@AuthenticationPrincipal String principal) {
        return conversations.listMemories(owner(principal));
    }

    @PostMapping("/memories")
    public Map<String, Object> createMemory(@Valid @RequestBody MemoryRequest body,
                                            @AuthenticationPrincipal String principal) {
        return conversations.createMemory(owner(principal), body.kind(), body.content());
    }

    @PutMapping("/memories/{id}")
    public Map<String, Object> updateMemory(@PathVariable UUID id, @Valid @RequestBody MemoryRequest body,
                                            @AuthenticationPrincipal String principal) {
        return conversations.updateMemory(owner(principal), id, body.kind(), body.content());
    }

    @DeleteMapping("/memories/{id}")
    public Map<String, Object> deleteMemory(@PathVariable UUID id,
                                            @AuthenticationPrincipal String principal) {
        return conversations.deleteMemory(owner(principal), id);
    }

    /**
     * Resolves the owner from the authenticated principal alone.
     *
     * <p>Parsed explicitly rather than cast inside the SQL, so a malformed principal produces a
     * clean refusal rather than a database cast error surfacing as a 500.
     */
    static UUID owner(String principal) {
        if (principal == null || principal.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        try {
            return UUID.fromString(principal);
        } catch (IllegalArgumentException e) {
            throw new org.springframework.security.access.AccessDeniedException("Not permitted");
        }
    }

    /** The same correlation id that appears in the error envelope and in server logs. */
    private static String requestId() {
        return MDC.get("request_id");
    }
}
