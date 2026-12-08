package com.fittrack.api;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Central error contract for the API.
 *
 * <p>Every error response is structured JSON carrying a stable machine-readable {@code code}, a
 * safe human-readable {@code message} and the request correlation id. Stack traces, SQL text,
 * JDBC URLs, filesystem paths, JWT contents, provider credentials and internal exception class
 * names are never returned to a client; they stay in server-side logs.
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    /** Correlation id for the in-flight request, or null outside a request scope. */
    private static String correlation() {
        String value = MDC.get("request_id");
        return value == null ? null : value;
    }

    /** Builds the stable error envelope, adding the correlation id when one is available. */
    static Map<String, Object> body(int status, String error, String code, String message) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", status);
        body.put("error", error);
        body.put("code", code);
        body.put("message", message);
        String id = correlation();
        if (id != null) body.put("request_id", id);
        return body;
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<?> bad(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "invalid_request", e.getMessage()));
    }

    /** A malformed multipart body (missing file part, wrong boundary) is a client error, not a 500. */
    @ExceptionHandler(org.springframework.web.multipart.support.MissingServletRequestPartException.class)
    ResponseEntity<?> missingPart(org.springframework.web.multipart.support.MissingServletRequestPartException e) {
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "invalid_request",
                "Upload is missing the required file part"));
    }

    @ExceptionHandler(org.springframework.web.multipart.MultipartException.class)
    ResponseEntity<?> multipart(org.springframework.web.multipart.MultipartException e) {
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "invalid_request",
                "Upload could not be read"));
    }

    /** Wrong content type for an upload endpoint (e.g. JSON instead of multipart) is a 415, not a 500. */
    @ExceptionHandler(org.springframework.web.HttpMediaTypeNotSupportedException.class)
    ResponseEntity<?> mediaType(org.springframework.web.HttpMediaTypeNotSupportedException e) {
        return ResponseEntity.status(415).body(body(415, "Unsupported Media Type", "unsupported_media_type",
                "Content-Type is not supported"));
    }

    @ExceptionHandler(java.util.NoSuchElementException.class)
    ResponseEntity<?> missing(java.util.NoSuchElementException e) {
        return ResponseEntity.status(404).body(body(404, "Not Found", "not_found", e.getMessage()));
    }

    @ExceptionHandler(org.springframework.web.HttpRequestMethodNotSupportedException.class)
    ResponseEntity<?> methodNotSupported(org.springframework.web.HttpRequestMethodNotSupportedException e) {
        // Deliberately 404, not 405: the acceptance suite pins this so an unsupported method
        // cannot be used to enumerate which routes exist (see AuthorizationMatrixAcceptanceTest).
        return ResponseEntity.status(404).body(body(404, "Not Found", "not_found", "Resource endpoint not found"));
    }

    /** An unmapped route is a client error, not an internal failure. */
    @ExceptionHandler(org.springframework.web.servlet.resource.NoResourceFoundException.class)
    ResponseEntity<?> noResource(org.springframework.web.servlet.resource.NoResourceFoundException e) {
        return ResponseEntity.status(404).body(body(404, "Not Found", "not_found", "Resource endpoint not found"));
    }

    @ExceptionHandler(org.springframework.web.bind.MethodArgumentNotValidException.class)
    ResponseEntity<?> invalid(org.springframework.web.bind.MethodArgumentNotValidException e) {
        String message = e.getBindingResult().getFieldErrors().stream()
                .map(f -> f.getField() + ": " + f.getDefaultMessage())
                .findFirst().orElse("Invalid request");
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "validation_failed", message));
    }

    @ExceptionHandler(org.springframework.http.converter.HttpMessageNotReadableException.class)
    ResponseEntity<?> unreadable(org.springframework.http.converter.HttpMessageNotReadableException e) {
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "malformed_body", "Invalid request body"));
    }

    @ExceptionHandler(org.springframework.security.access.AccessDeniedException.class)
    ResponseEntity<?> denied(org.springframework.security.access.AccessDeniedException e) {
        return ResponseEntity.status(403).body(body(403, "Forbidden", "forbidden",
                e.getMessage() == null ? "Access denied" : e.getMessage()));
    }

    /**
     * An unparseable path variable or query parameter is a client error, so it must surface as a
     * structured 400 rather than an opaque 500.
     */
    @ExceptionHandler(org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class)
    ResponseEntity<?> typeMismatch(org.springframework.web.method.annotation.MethodArgumentTypeMismatchException e) {
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "invalid_parameter",
                e.getName() + " has an invalid value"));
    }

    /**
     * A required query parameter that was not supplied is a client error.
     *
     * <p>Without this, a request such as {@code /calendar/summary?to=...} escapes as an opaque 500
     * because the exception is not otherwise mapped. A missing bound is a bad request, and saying so
     * is what lets the calendar contract distinguish an invalid window from a server fault.
     */
    @ExceptionHandler(org.springframework.web.bind.MissingServletRequestParameterException.class)
    ResponseEntity<?> missingParameter(org.springframework.web.bind.MissingServletRequestParameterException e) {
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "invalid_parameter",
                e.getParameterName() + " is required"));
    }

    /** A malformed path UUID is a client error and must not reveal whether the id exists. */
    @ExceptionHandler(org.springframework.web.method.annotation.MethodArgumentConversionNotSupportedException.class)
    ResponseEntity<?> conversion(
            org.springframework.web.method.annotation.MethodArgumentConversionNotSupportedException e) {
        return ResponseEntity.badRequest().body(body(400, "Bad Request", "invalid_parameter",
                "A parameter has an unsupported type"));
    }

    /**
     * A health record batch that carried no usable IANA timezone.
     *
     * <p>Given its own handler so the response carries a stable, actionable {@code timezone_required}
     * code instead of the generic {@code request_failed}. A bridge can act on that code directly
     * (send the device's zone, or call the timezone endpoint) without parsing English, and the
     * distinction deserves a dedicated type because the cause is never a malformed request - it is a
     * missing calendar, which is the one thing this endpoint must never guess at.
     */
    @ExceptionHandler(com.fittrack.health.TimezoneRequiredException.class)
    ResponseEntity<?> timezoneRequired(com.fittrack.health.TimezoneRequiredException e) {
        return ResponseEntity.status(400)
                .body(body(400, "Bad Request", "timezone_required", e.getMessage()));
    }

    @ExceptionHandler(org.springframework.web.server.ResponseStatusException.class)
    ResponseEntity<?> status(org.springframework.web.server.ResponseStatusException e) {
        int code = e.getStatusCode().value();
        String message = e.getReason() == null ? "Request failed" : e.getReason();
        String error = code == 409 ? "Conflict" : code == 404 ? "Not Found" : code == 401 ? "Unauthorized"
                : code == 403 ? "Forbidden" : code == 429 ? "Too Many Requests" : "Bad Request";
        String stable = code == 429 ? "rate_limited" : code == 409 ? "conflict" : "request_failed";
        return ResponseEntity.status(code).body(body(code, error, stable, message));
    }

    @ExceptionHandler(com.fittrack.ai.AiUsageService.QuotaExceededException.class)
    ResponseEntity<?> quota(com.fittrack.ai.AiUsageService.QuotaExceededException e) {
        return ResponseEntity.status(429)
                .body(body(429, "Too Many Requests", "ai_quota_exceeded", "AI request limit exceeded"));
    }

    /**
     * AI provider faults keep the existing 502 envelope but carry only a closed-set safe code and
     * message. The provider's own message/body is discarded: it may contain request data or a key.
     */
    @ExceptionHandler(com.fittrack.ai.AiProviderException.class)
    ResponseEntity<?> provider(com.fittrack.ai.AiProviderException e) {
        return ResponseEntity.status(502)
                .body(body(502, "Bad Gateway", aiProviderCode(e.category()), aiProviderMessage(e.category())));
    }

    private static String aiProviderCode(String category) {
        if ("configuration".equals(category) || "not_configured".equals(category))
            return "ai_configuration_error";
        if ("provider_request".equals(category) || "malformed".equals(category))
            return "ai_invalid_request";
        if ("no_food_detected".equals(category)) return "no_food_detected";
        return "ai_provider_unavailable";
    }

    private static String aiProviderMessage(String category) {
        for (com.fittrack.ai.AiErrorCategory value : com.fittrack.ai.AiErrorCategory.values()) {
            if (value.code().equals(category)) return value.userMessage();
        }
        return "AI provider unavailable";
    }

    @ExceptionHandler(com.fittrack.health.HealthProviderException.class)
    ResponseEntity<?> healthProvider(com.fittrack.health.HealthProviderException e) {
        String category = e.category();
        int code = "auth".equals(category) ? 401 : 502;
        return ResponseEntity.status(code).body(body(code, code == 401 ? "Unauthorized" : "Bad Gateway",
                "health_provider_" + category, "Health provider " + category));
    }

    /**
     * Unexpected failures are logged server-side and returned as an opaque 500.
     *
     * <p>The log carries the exception type and a redacted message, never the throwable itself.
     * A constraint violation reports the offending column and value, for example
     * {@code Key (token_hash)=(...)}, so logging it verbatim would write a token hash to disk.
     * Set logging level DEBUG for this logger to get the full stack trace when diagnosing a
     * specific incident.
     */
    @ExceptionHandler(Exception.class)
    ResponseEntity<?> other(Exception e) {
        String type = e.getClass().getName();
        if (correlation() != null) MDC.put("error_type", type);
        log.error("unhandled_exception type={} message={}", type, redact(String.valueOf(e.getMessage())));
        if (log.isDebugEnabled()) log.debug("unhandled_exception_detail", e);
        return ResponseEntity.internalServerError()
                .body(body(500, "Internal Server Error", "internal_error", "Unexpected error"));
    }

    /**
     * Removes credential-shaped values from a message before it is logged.
     *
     * <p>Redacts long hex runs (refresh-token hashes) and JWT-shaped segments. This is a
     * defence in depth: the handler should not be the thing that decides a message is safe.
     */
    static String redact(String message) {
        if (message == null) return "";
        return message
                // "Bearer <jwt>" is covered separately: a generic value pattern stops at the
                // space and would leave the token itself behind.
                .replaceAll("(?i)Bearer\\s+\\S+", "Bearer [redacted]")
                .replaceAll("(?i)(token_hash|password|token|secret|authorization)(\\s*[:=]\\s*\\(?)[^)\\s,;]+", "$1$2[redacted]")
                .replaceAll("\\b[0-9a-f]{32,}\\b", "[redacted-hash]")
                .replaceAll("\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]+", "[redacted-jwt]");
    }

}
