-- +goose Up
-- Agent pack slice S7: personal Attack+Defense assignments. New individual
-- modules get one private repository per (module, user). The legacy external
-- assignment tables (011) stay untouched and remain the distinct legacy mode;
-- personal assignments reference no integration (no fictitious second
-- checkout), resolving the migration-011 NOT NULL trap explicitly.

CREATE TABLE ad_personal_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module_id UUID NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    repo_id TEXT NOT NULL CHECK (repo_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$'),
    starter_revision TEXT NOT NULL CHECK (char_length(starter_revision) BETWEEN 1 AND 128),
    branch TEXT NOT NULL DEFAULT 'main' CHECK (branch = 'main'),
    head_sha TEXT NOT NULL DEFAULT '' CHECK (head_sha = '' OR head_sha ~ '^[A-Fa-f0-9]{40}$|^[A-Fa-f0-9]{64}$'),
    last_tested_sha TEXT NOT NULL DEFAULT '' CHECK (last_tested_sha = '' OR last_tested_sha ~ '^[A-Fa-f0-9]{40}$|^[A-Fa-f0-9]{64}$'),
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REVOKED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    UNIQUE (module_id, user_id)
);
-- An opaque repository id is never reused by a second assignment.
CREATE UNIQUE INDEX ad_personal_assignments_repo_uq ON ad_personal_assignments (repo_id);

CREATE TABLE ad_run_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id UUID NOT NULL REFERENCES ad_personal_assignments(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL CHECK (char_length(idempotency_key) BETWEEN 16 AND 128),
    expected_commit_sha TEXT NOT NULL CHECK (expected_commit_sha ~ '^[A-Fa-f0-9]{40}$|^[A-Fa-f0-9]{64}$'),
    attempt_no INTEGER NOT NULL CHECK (attempt_no >= 1),
    trigger TEXT NOT NULL DEFAULT 'manual' CHECK (trigger IN ('manual')),
    status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','PASSED','FAILED','ERROR','CANCELED','TIMED_OUT')),
    run_id UUID REFERENCES ad_runs(id) ON DELETE SET NULL,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    CHECK (finished_at IS NULL OR started_at IS NOT NULL),
    UNIQUE (assignment_id, idempotency_key)
);
CREATE INDEX ad_run_attempts_assignment_idx ON ad_run_attempts (assignment_id, created_at);

CREATE TABLE ad_regrade_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module_id UUID NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'PREVIEW' CHECK (status IN ('PREVIEW','APPLIED','REVERSED','DISCARDED')),
    reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 2000),
    scope JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    applied_at TIMESTAMPTZ,
    reversed_at TIMESTAMPTZ
);
CREATE INDEX ad_regrade_batches_module_idx ON ad_regrade_batches (module_id, created_at);

-- +goose Down
DROP TABLE IF EXISTS ad_regrade_batches;
DROP TABLE IF EXISTS ad_run_attempts;
DROP TABLE IF EXISTS ad_personal_assignments;
