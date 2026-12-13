package com.fittrack.coach;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.UUID;

/**
 * Persistence for Coach conversations and memories (V28).
 *
 * <p>Every read/write is owner-scoped from the authenticated principal: a conversation or memory
 * belonging to someone else is indistinguishable from one that does not exist (404), matching the
 * rest of the social/coach surface. This service holds no provider or quota logic; the controller
 * orchestrates a send around its two transactional halves ({@link #beginExchange} /
 * {@link #completeExchange}) so a provider failure never loses the user's turn and a retry with
 * the same idempotency key resumes instead of duplicating.
 */
@Service
public class CoachConversationService {

    static final Set<String> MEMORY_KINDS = Set.of("injury", "equipment", "schedule", "goal", "preference", "fact");
    static final int MAX_HISTORY_TURNS = 12;
    static final int MAX_MEMORY_LINES = 30;
    static final int MESSAGE_PREVIEW_CHARS = 400;

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public CoachConversationService(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    // ------------------------------------------------------------------ conversations

    public List<Map<String, Object>> listConversations(UUID user) {
        return jdbc.queryForList(
                "select c.id, c.title, c.created_at, c.updated_at,"
                        + " (select count(*) from coach_messages m where m.conversation_id=c.id) as message_count"
                        + " from coach_conversations c where c.user_id=CAST(? AS uuid)"
                        + " order by c.updated_at desc limit 50", user)
                .stream().map(this::conversationView).toList();
    }

    @Transactional
    public Map<String, Object> createConversation(UUID user, String title) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into coach_conversations(id,user_id,title) values (CAST(? AS uuid),CAST(? AS uuid),?)",
                id, user, cleanTitle(title));
        return conversationView(conversationRow(id, user));
    }

    public Map<String, Object> getConversation(UUID user, UUID conversationId) {
        Map<String, Object> conversation = conversationView(conversationRow(conversationId, user));
        List<Map<String, Object>> messages = jdbc.queryForList(
                "select * from coach_messages where conversation_id=CAST(? AS uuid) and user_id=CAST(? AS uuid)"
                        + " order by created_at asc, id asc", conversationId, user)
                .stream().map(this::messageView).toList();
        conversation.put("messages", messages);
        return conversation;
    }

    @Transactional
    public Map<String, Object> deleteConversation(UUID user, UUID conversationId) {
        int removed = jdbc.update("delete from coach_conversations where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)",
                conversationId, user);
        if (removed == 0) throw new NoSuchElementException("Conversation not found");
        return Map.of("deleted", true);
    }

    private Map<String, Object> conversationRow(UUID id, UUID user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from coach_conversations where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (rows.isEmpty()) throw new NoSuchElementException("Conversation not found");
        return rows.get(0);
    }

    private Map<String, Object> conversationView(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put("title", row.get("title"));
        out.put("created_at", String.valueOf(row.get("created_at")));
        out.put("updated_at", String.valueOf(row.get("updated_at")));
        if (row.containsKey("message_count")) out.put("message_count", row.get("message_count"));
        return out;
    }

    private static String cleanTitle(String title) {
        if (title == null || title.isBlank()) return null;
        String trimmed = title.trim();
        return trimmed.length() > 160 ? trimmed.substring(0, 160) : trimmed;
    }

    // ------------------------------------------------------------------ messages

    /**
     * The persisted half of a send: either the already-completed exchange for this idempotency
     * key (replay), the existing user turn awaiting its retry, or a freshly inserted user turn.
     * Returns a map with {@code replay} (the completed assistant view) or {@code user_message}
     * plus {@code history} captured before this turn was added.
     */
    @Transactional
    public Map<String, Object> beginExchange(UUID user, UUID conversationId, String content,
                                             String idempotencyKey) {
        conversationRow(conversationId, user);

        if (idempotencyKey != null && !idempotencyKey.isBlank()) {
            List<Map<String, Object>> prior = jdbc.queryForList(
                    "select * from coach_messages where user_id=CAST(? AS uuid) and idempotency_key=? order by created_at asc",
                    user, idempotencyKey);
            for (Map<String, Object> m : prior) {
                if (conversationId.equals(uuidOf(m.get("conversation_id"))) && "assistant".equals(m.get("role"))) {
                    return Map.of("replay", true, "assistant_message", messageView(m));
                }
            }
            for (Map<String, Object> m : prior) {
                if (conversationId.equals(uuidOf(m.get("conversation_id"))) && "user".equals(m.get("role"))) {
                    return Map.of("replay", false, "user_message", messageView(m),
                            "history", recentHistory(user, conversationId, uuidOf(m.get("id"))));
                }
            }
        }

        List<Map<String, Object>> history = recentHistory(user, conversationId, null);
        UUID id = UUID.randomUUID();
        jdbc.update("insert into coach_messages(id,conversation_id,user_id,role,content,idempotency_key)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),'user',?,?)",
                id, conversationId, user, content, blankToNull(idempotencyKey));
        jdbc.update("update coach_conversations set updated_at=now(),"
                        + " title=coalesce(title, ?) where id=CAST(? AS uuid)",
                content.length() > 60 ? content.substring(0, 60) : content, conversationId);
        Map<String, Object> row = jdbc.queryForList(
                "select * from coach_messages where id=CAST(? AS uuid)", id).get(0);
        return Map.of("replay", false, "user_message", messageView(row), "history", history);
    }

    /** The assistant half of a send, persisted only after the provider answer validated. */
    @Transactional
    public Map<String, Object> completeExchange(UUID user, UUID conversationId, String summary,
                                                Map<String, Object> insight, String model, String idempotencyKey) {
        conversationRow(conversationId, user);
        UUID id = UUID.randomUUID();
        String insightJson;
        try {
            insightJson = mapper.writeValueAsString(insight);
        } catch (Exception e) {
            throw new IllegalStateException("coach insight serialization failed", e);
        }
        // The assistant row carries the same key (non-unique: the index covers user turns only)
        // so a replay lookup by key finds the completed exchange.
        jdbc.update("insert into coach_messages(id,conversation_id,user_id,role,content,insight,model,idempotency_key)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),'assistant',?,CAST(? AS jsonb),?,?)",
                id, conversationId, user, summary, insightJson, model, blankToNull(idempotencyKey));
        jdbc.update("update coach_conversations set updated_at=now() where id=CAST(? AS uuid)", conversationId);
        Map<String, Object> row = jdbc.queryForList(
                "select * from coach_messages where id=CAST(? AS uuid)", id).get(0);
        return messageView(row);
    }

    /** Recent turns for context, oldest first, excluding {@code beforeId} (the resumed user turn). */
    private List<Map<String, Object>> recentHistory(UUID user, UUID conversationId, UUID beforeId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from coach_messages where conversation_id=CAST(? AS uuid) and user_id=CAST(? AS uuid)"
                        + (beforeId == null ? "" : " and id<>CAST(? AS uuid)")
                        + " order by created_at desc, id desc limit " + (MAX_HISTORY_TURNS + 1),
                beforeId == null ? new Object[] {conversationId, user} : new Object[] {conversationId, user, beforeId});
        java.util.Collections.reverse(rows);
        if (rows.size() > MAX_HISTORY_TURNS) rows = rows.subList(rows.size() - MAX_HISTORY_TURNS, rows.size());
        return rows.stream().map(row -> {
            String content = String.valueOf(row.get("content"));
            Map<String, Object> turn = new LinkedHashMap<>();
            turn.put("role", row.get("role"));
            turn.put("content", content.length() > MESSAGE_PREVIEW_CHARS
                    ? content.substring(0, MESSAGE_PREVIEW_CHARS) : content);
            return turn;
        }).toList();
    }

    private Map<String, Object> messageView(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put("conversation_id", row.get("conversation_id"));
        out.put("role", row.get("role"));
        out.put("content", row.get("content"));
        out.put("model", row.get("model"));
        out.put("created_at", String.valueOf(row.get("created_at")));
        Object insight = row.get("insight");
        if (insight == null) {
            out.put("insight", null);
        } else if (insight instanceof Map<?, ?> map) {
            @SuppressWarnings("unchecked")
            Map<String, Object> typed = (Map<String, Object>) map;
            out.put("insight", typed);
        } else {
            try {
                out.put("insight", mapper.readValue(String.valueOf(insight), new TypeReference<Map<String, Object>>() {}));
            } catch (Exception e) {
                out.put("insight", null);
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ memories

    public List<Map<String, Object>> listMemories(UUID user) {
        return jdbc.queryForList(
                "select * from coach_memories where user_id=CAST(? AS uuid) order by created_at asc, id asc", user)
                .stream().map(this::memoryView).toList();
    }

    @Transactional
    public Map<String, Object> createMemory(UUID user, String kind, String content) {
        String cleanKind = cleanKind(kind);
        String cleanContent = cleanContent(content);
        UUID id = UUID.randomUUID();
        jdbc.update("insert into coach_memories(id,user_id,kind,content) values (CAST(? AS uuid),CAST(? AS uuid),?,?)",
                id, user, cleanKind, cleanContent);
        return memoryView(jdbc.queryForList("select * from coach_memories where id=CAST(? AS uuid)", id).get(0));
    }

    @Transactional
    public Map<String, Object> updateMemory(UUID user, UUID id, String kind, String content) {
        String cleanKind = cleanKind(kind);
        String cleanContent = cleanContent(content);
        int updated = jdbc.update("update coach_memories set kind=?, content=?, updated_at=now()"
                        + " where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", cleanKind, cleanContent, id, user);
        if (updated == 0) throw new NoSuchElementException("Memory not found");
        return memoryView(jdbc.queryForList("select * from coach_memories where id=CAST(? AS uuid)", id).get(0));
    }

    @Transactional
    public Map<String, Object> deleteMemory(UUID user, UUID id) {
        int removed = jdbc.update("delete from coach_memories where id=CAST(? AS uuid) and user_id=CAST(? AS uuid)", id, user);
        if (removed == 0) throw new NoSuchElementException("Memory not found");
        return Map.of("deleted", true);
    }

    /** Active memory lines for the Coach context, bounded. */
    public List<Map<String, Object>> memoryLines(UUID user) {
        return jdbc.queryForList(
                "select kind, content from coach_memories where user_id=CAST(? AS uuid)"
                        + " order by created_at asc, id asc limit " + MAX_MEMORY_LINES, user)
                .stream().map(row -> {
                    Map<String, Object> line = new LinkedHashMap<>();
                    line.put("kind", row.get("kind"));
                    line.put("content", row.get("content"));
                    return line;
                }).toList();
    }

    private Map<String, Object> memoryView(Map<String, Object> row) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put("kind", row.get("kind"));
        out.put("content", row.get("content"));
        out.put("created_at", String.valueOf(row.get("created_at")));
        out.put("updated_at", String.valueOf(row.get("updated_at")));
        return out;
    }

    private static String cleanKind(String kind) {
        if (kind == null || kind.isBlank()) return "fact";
        String cleaned = kind.trim().toLowerCase();
        if (!MEMORY_KINDS.contains(cleaned)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "kind must be one of " + MEMORY_KINDS);
        }
        return cleaned;
    }

    private static String cleanContent(String content) {
        String trimmed = content == null ? "" : content.trim();
        if (trimmed.isEmpty() || trimmed.length() > 300) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "content must be between 1 and 300 characters");
        }
        return trimmed;
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static UUID uuidOf(Object v) {
        return v instanceof UUID u ? u : UUID.fromString(String.valueOf(v));
    }
}
