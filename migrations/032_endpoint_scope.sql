-- +goose Up
-- G1/N1: scope the live port uniqueness to PUBLIC rows. PRIVATE endpoints are
-- written with host='pending' and the service target port; the broad index
-- made two private pending services on the same target port (e.g. two
-- databases on 5432, cross-instance) mutually exclusive and consumed the
-- public lease namespace. PRIVATE endpoint identity is
-- (instance_id, node_key, key) — enforced by the table's own UNIQUE — and
-- needs no global port claim.

DROP INDEX IF EXISTS instance_endpoints_live_port_uq;
CREATE UNIQUE INDEX instance_endpoints_live_public_port_uq
    ON instance_endpoints (host, port)
    WHERE released_at IS NULL AND exposure = 'PUBLIC';

-- +goose Down
-- Restoring the broad index fails loudly while private pending rows exist:
-- they would violate it and legacy behavior must not silently change.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'instance_endpoints'::regclass AND attname = 'exposure' AND NOT attisdropped
    ) THEN
        IF EXISTS (
            SELECT 1 FROM instance_endpoints
            WHERE released_at IS NULL AND exposure <> 'PUBLIC'
              AND EXISTS (
                SELECT 1 FROM instance_endpoints other
                WHERE other.instance_id <> instance_endpoints.instance_id
                  AND other.host = instance_endpoints.host
                  AND other.port = instance_endpoints.port
                  AND other.released_at IS NULL
              )
        ) THEN
            RAISE EXCEPTION 'migration 032 down requires non-conflicting private pending rows';
        END IF;
    END IF;
END
$$;
-- +goose StatementEnd
DROP INDEX IF EXISTS instance_endpoints_live_public_port_uq;
CREATE UNIQUE INDEX instance_endpoints_live_port_uq
    ON instance_endpoints (host, port) WHERE released_at IS NULL;
