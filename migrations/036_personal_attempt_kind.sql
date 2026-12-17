-- Personal A+D attempt kind. Personal runs previously hard-wired EXPLOIT;
-- defense testing (PATCH) is the same isolated checker against the learner's
-- pinned checkout with patch semantics: the exploit must fail and the
-- regression suite must pass.
-- +goose Up
ALTER TABLE ad_run_attempts
    ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'EXPLOIT';
ALTER TABLE ad_run_attempts
    DROP CONSTRAINT IF EXISTS ad_run_attempts_kind_check;
ALTER TABLE ad_run_attempts
    ADD CONSTRAINT ad_run_attempts_kind_check CHECK (kind IN ('EXPLOIT','PATCH'));

-- +goose Down
ALTER TABLE ad_run_attempts DROP CONSTRAINT IF EXISTS ad_run_attempts_kind_check;
ALTER TABLE ad_run_attempts DROP COLUMN IF EXISTS kind;
