-- +goose Up
-- Agent pack slice S2: artifact metadata, resumable uploads, immutable build
-- jobs and the shared async operation ledger. Blobs live in object storage;
-- these tables own identity, references and lifecycle only.

CREATE TABLE artifacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    digest TEXT NOT NULL CHECK (digest ~ '^sha256:[a-f0-9]{64}$'),
    media_type TEXT NOT NULL CHECK (char_length(media_type) BETWEEN 1 AND 255),
    physical_bytes BIGINT NOT NULL CHECK (physical_bytes >= 0),
    virtual_bytes BIGINT NOT NULL DEFAULT 0 CHECK (virtual_bytes >= 0),
    source_kind TEXT NOT NULL CHECK (source_kind IN ('build','upload','disk','oci_ingest','derived')),
    provenance JSONB NOT NULL DEFAULT '{}',
    integration_id UUID REFERENCES integrations(id) ON DELETE SET NULL,
    provider_uid TEXT,
    state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','PENDING','ERROR','GC_CANDIDATE')),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, digest)
);
CREATE INDEX artifacts_project_idx ON artifacts (project_id, state);

CREATE TABLE uploads (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    principal_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    kind TEXT NOT NULL CHECK (kind IN ('package','source','disk','attachment')),
    quota_bytes BIGINT NOT NULL CHECK (quota_bytes >= 0),
    received_bytes BIGINT NOT NULL DEFAULT 0 CHECK (received_bytes >= 0),
    checksum TEXT,
    part_ledger JSONB NOT NULL DEFAULT '[]',
    target_project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    target_revision INTEGER,
    apply_idempotency_key TEXT CHECK (char_length(apply_idempotency_key) BETWEEN 16 AND 128),
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','COMPLETED','ABORTED','EXPIRED')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (expires_at > created_at)
);
CREATE INDEX uploads_expiry_idx ON uploads (status, expires_at);

CREATE TABLE build_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    input_hash TEXT NOT NULL CHECK (input_hash ~ '^[a-f0-9]{64}$'),
    scope TEXT NOT NULL CHECK (scope IN ('author','checker','platform')),
    state TEXT NOT NULL CHECK (state IN ('QUEUED','PREPARING','BUILDING','PUSHING','VERIFYING','SUCCEEDED','FAILED','CANCELED','TIMED_OUT')),
    stage_since TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    lease_owner TEXT,
    lease_expires_at TIMESTAMPTZ,
    fencing_generation BIGINT NOT NULL DEFAULT 0 CHECK (fencing_generation >= 0),
    log_ref TEXT,
    output_artifact_id UUID REFERENCES artifacts(id) ON DELETE SET NULL,
    error_code TEXT CHECK (char_length(error_code) <= 64),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX build_jobs_input_scope_uq ON build_jobs (project_id, input_hash, scope, state)
    WHERE state IN ('QUEUED','PREPARING','BUILDING','PUSHING','VERIFYING','SUCCEEDED');
CREATE INDEX build_jobs_state_idx ON build_jobs (state, lease_expires_at);

CREATE TABLE operations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind TEXT NOT NULL CHECK (kind IN ('UPLOAD','CONVERT','BUILD','TRIAL','LAB','CHECK','TEARDOWN','IMPORT','PUBLISH')),
    state TEXT NOT NULL CHECK (state IN ('QUEUED','RUNNING','SUCCEEDED','FAILED','CANCELED','TIMED_OUT')),
    cleanup_state TEXT NOT NULL DEFAULT 'PENDING' CHECK (cleanup_state IN ('PENDING','RUNNING','DONE','FAILED')),
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    scope_type TEXT CHECK (scope_type IN ('project','instance','module','board')),
    scope_id UUID,
    progress JSONB NOT NULL DEFAULT '{}',
    log_ref TEXT,
    request_id TEXT CHECK (char_length(request_id) <= 64),
    idempotency_key TEXT CHECK (char_length(idempotency_key) BETWEEN 16 AND 128),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (finished_at IS NULL OR started_at IS NOT NULL)
);
CREATE UNIQUE INDEX operations_idempotency_uq ON operations (kind, scope_type, scope_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;
CREATE INDEX operations_scope_idx ON operations (scope_type, scope_id, created_at);

-- +goose Down
DROP TABLE IF EXISTS operations;
DROP TABLE IF EXISTS build_jobs;
DROP TABLE IF EXISTS uploads;
DROP TABLE IF EXISTS artifacts;
