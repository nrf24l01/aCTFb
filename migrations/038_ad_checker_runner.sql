-- A+D checker runner: the compute integration that executes the isolated
-- checker container. NULL keeps the legacy dev topology (the ad-worker's
-- local docker CLI). A non-null value follows the instance trust model: the
-- trusted ad-worker resolves the integration (strict settings, sealed
-- credentials), ships the sanitized checkouts through the Engine API archive
-- endpoint (never host bind mounts) and runs the checker on that runner
-- machine.
-- +goose Up
ALTER TABLE ad_configs
    ADD COLUMN IF NOT EXISTS checker_integration_id UUID NULL
    REFERENCES integrations(id) ON DELETE SET NULL;

-- +goose Down
ALTER TABLE ad_configs DROP COLUMN IF EXISTS checker_integration_id;
