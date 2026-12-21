-- API tokens: admin-created bearer credentials for AI agents. Secrets are
-- stored as SHA-256 hashes only; grants carry per-token permission scopes as
-- JSONB (validated against the permission registry at write time). A partial
-- unique index keeps one live token per (user, name); revoked tokens free the
-- name for reuse.
-- +goose Up
CREATE TABLE api_tokens (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    secret_hash BYTEA NOT NULL,
    grants JSONB NOT NULL,
    created_by UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NULL,
    last_used_at TIMESTAMPTZ NULL,
    revoked_at TIMESTAMPTZ NULL
);
CREATE UNIQUE INDEX api_tokens_user_live_name_idx
    ON api_tokens (user_id, name) WHERE revoked_at IS NULL;
ALTER TABLE audit_events
    ADD COLUMN IF NOT EXISTS token_id UUID NULL;

-- +goose Down
ALTER TABLE audit_events DROP COLUMN IF EXISTS token_id;
DROP INDEX IF EXISTS api_tokens_user_live_name_idx;
DROP TABLE IF EXISTS api_tokens;
