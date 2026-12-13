-- V28: persisted Coach conversations and coach memory.
--
-- The single-request Coach (POST /coach/insights) is unchanged. Conversations add a
-- chat surface on the same provider/context/quota machinery:
--   coach_conversations: one thread per user topic; title is derived from the first
--     user message when the client does not supply one.
--   coach_messages: user turns and assistant turns. Assistant turns store the
--     validated insight payload (jsonb) beside its summary text, so history can be
--     re-rendered exactly as produced. idempotency_key (unique per user, partial)
--     makes a retried send resumable instead of double-billed or duplicated.
--   coach_memories: user-authored notes (injury, equipment, schedule, goal,
--     preference, fact) injected into the Coach context block. Deliberately NOT
--     auto-extracted from chat in this increment: the user writes and owns every
--     memory line, sees exactly what was sent, and can delete any of it.

CREATE TABLE coach_conversations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    title varchar(160),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_coach_conversations_user ON coach_conversations (user_id, updated_at DESC);

CREATE TABLE coach_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES coach_conversations(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    role varchar(20) NOT NULL CHECK (role IN ('user', 'assistant')),
    content text NOT NULL,
    insight jsonb,
    model varchar(100),
    idempotency_key varchar(120),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_coach_messages_conversation ON coach_messages (conversation_id, created_at);
CREATE UNIQUE INDEX idx_coach_messages_idempotency
    ON coach_messages (user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND role = 'user';

CREATE TABLE coach_memories (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    kind varchar(30) NOT NULL DEFAULT 'fact'
        CHECK (kind IN ('injury', 'equipment', 'schedule', 'goal', 'preference', 'fact')),
    content text NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 300),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_coach_memories_user ON coach_memories (user_id, created_at);
