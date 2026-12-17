-- +goose Up
-- Agent pack build-worker slice: the durable build input payload keyed by the
-- input hash. The queue carries only the job id and input hash; the worker
-- resolves exactly what to build from here, so a replayed or reordered queue
-- message can never build the wrong bytes.

CREATE TABLE build_payloads (
    input_hash TEXT PRIMARY KEY CHECK (input_hash ~ '^[a-f0-9]{64}$'),
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    payload JSONB NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- +goose Down
DROP TABLE IF EXISTS build_payloads;
