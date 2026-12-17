-- Personal A+D re-runs: the ad_runs logical-dedup unique index governs the
-- team/webhook flow (one run per module×subject×kind×commit, dedup by
-- delivery). Personal runs are one-per-attempt: a learner may legitimately
-- run tests on the same commit repeatedly (infra failure retry, re-verify).
-- Scope the logical index to legacy runs only.
-- +goose Up
DROP INDEX IF EXISTS ad_runs_logical_uq;
CREATE UNIQUE INDEX ad_runs_logical_uq
    ON ad_runs (module_id, subject_type, subject_id, kind, lower(commit_sha))
    WHERE personal_attempt_id IS NULL;

-- +goose Down
DROP INDEX IF EXISTS ad_runs_logical_uq;
CREATE UNIQUE INDEX ad_runs_logical_uq
    ON ad_runs (module_id, subject_type, subject_id, kind, lower(commit_sha));
