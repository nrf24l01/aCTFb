-- +goose Up
-- Personal runs are the discriminated variant of ad_runs: the legacy
-- repository_assignment_id stays NOT NULL for existing rows via CHECK, and
-- personal runs reference ad_personal_assignments instead. No dummy
-- integration ids are inserted (spec: compatibility traps, 05).

ALTER TABLE ad_runs
    ALTER COLUMN repository_assignment_id DROP NOT NULL,
    ADD COLUMN personal_attempt_id UUID REFERENCES ad_run_attempts(id) ON DELETE CASCADE;

-- Exactly one parent: legacy runs keep the assignment FK, personal runs
-- reference the attempt.
ALTER TABLE ad_runs
    ADD CONSTRAINT ad_runs_parent_check CHECK (
        (repository_assignment_id IS NOT NULL)::int + (personal_attempt_id IS NOT NULL)::int = 1
    );

CREATE UNIQUE INDEX ad_runs_personal_attempt_uq ON ad_runs (personal_attempt_id)
    WHERE personal_attempt_id IS NOT NULL;

-- +goose Down
-- The guard runs BEFORE the column is dropped (order matters): refuse while
-- personal runs exist, then drop the index/constraint/column and restore the
-- legacy NOT NULL.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'ad_runs'::regclass AND attname = 'personal_attempt_id' AND NOT attisdropped
    ) THEN
        IF EXISTS (SELECT 1 FROM ad_runs WHERE personal_attempt_id IS NOT NULL) THEN
            RAISE EXCEPTION 'migration 031 down requires all ad_runs rows to be legacy runs';
        END IF;
    END IF;
END
$$;
-- +goose StatementEnd
DROP INDEX IF EXISTS ad_runs_personal_attempt_uq;
ALTER TABLE ad_runs DROP CONSTRAINT IF EXISTS ad_runs_parent_check;
ALTER TABLE ad_runs DROP COLUMN IF EXISTS personal_attempt_id;
ALTER TABLE ad_runs ALTER COLUMN repository_assignment_id SET NOT NULL;
