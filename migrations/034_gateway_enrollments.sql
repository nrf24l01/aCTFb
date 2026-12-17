-- +goose Up
-- G2: gateway enrollment credentials. Only the SHA-256 verifier is stored;
-- the token is delivered exactly once. One-shot semantics with expiry.

CREATE TABLE gateway_enrollments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway_id UUID NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
    verifier CHAR(64) NOT NULL UNIQUE,
    issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
    used_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (expires_at > created_at)
);
CREATE INDEX gateway_enrollments_gateway_idx ON gateway_enrollments (gateway_id, created_at);

-- +goose Down
DROP TABLE IF EXISTS gateway_enrollments;
