-- +goose Up
-- Agent pack slice S7 (cont.): personal repository tokens. Verifiers are
-- stored hashed; the plaintext is delivered exactly once and revocable.

CREATE TABLE ad_personal_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id UUID NOT NULL REFERENCES ad_personal_assignments(id) ON DELETE CASCADE,
    verifier BYTEA NOT NULL UNIQUE CHECK (octet_length(verifier) = 32),
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (expires_at > created_at)
);
CREATE INDEX ad_personal_tokens_assignment_idx ON ad_personal_tokens (assignment_id, created_at);

-- +goose Down
DROP TABLE IF EXISTS ad_personal_tokens;
