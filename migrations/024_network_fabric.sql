-- +goose Up
-- Agent pack slice S3: per-fabric, per-logical-network lease allocation.
-- The legacy single-claim uniqueness (integration_id, allocation_key) stays
-- untouched for old manifests; new rows carry the operator fabric identity and
-- the logical network key so identical CIDRs can live per subject without
-- colliding across integrations.

ALTER TABLE instance_network_leases
    ADD COLUMN network_key TEXT NOT NULL DEFAULT '' CHECK (char_length(network_key) <= 128),
    ADD COLUMN fabric TEXT NOT NULL DEFAULT '' CHECK (char_length(fabric) <= 128);

-- The legacy integration-local uniqueness stays authoritative only for legacy
-- rows (fabric = ''). New fabric rows use the fabric-wide constraint, which is
-- what prevents cross-integration collisions on repeated CIDRs.
DROP INDEX IF EXISTS instance_network_leases_live_uq;
CREATE UNIQUE INDEX instance_network_leases_legacy_live_uq
    ON instance_network_leases (integration_id, allocation_key)
    WHERE released_at IS NULL AND fabric = '';

CREATE UNIQUE INDEX instance_network_leases_fabric_live_uq
    ON instance_network_leases (fabric, integration_id, network_key, allocation_key)
    WHERE released_at IS NULL AND fabric <> '';

CREATE INDEX instance_network_leases_fabric_idx
    ON instance_network_leases (fabric, network_key, released_at);

-- +goose Down
DROP INDEX IF EXISTS instance_network_leases_fabric_idx;
DROP INDEX IF EXISTS instance_network_leases_fabric_live_uq;
DROP INDEX IF EXISTS instance_network_leases_legacy_live_uq;
-- The legacy index cannot be restored while per-fabric rows exist: refuse
-- instead of destroying data (mirrors migration 017's guarded down).
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM instance_network_leases WHERE fabric <> '') THEN
        RAISE EXCEPTION 'migration 024 down requires all instance_network_leases rows to have fabric = ''''; fabric-scoped rows would violate the legacy uniqueness';
    END IF;
END
$$;
-- +goose StatementEnd
CREATE UNIQUE INDEX instance_network_leases_live_uq
    ON instance_network_leases (integration_id, allocation_key) WHERE released_at IS NULL;
ALTER TABLE instance_network_leases
    DROP COLUMN IF EXISTS fabric,
    DROP COLUMN IF EXISTS network_key;
