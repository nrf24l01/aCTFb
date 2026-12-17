-- +goose Up
-- G5: WireGuard profiles, peer devices, and the desired-state contract with
-- the actfb-wg-gateway process. Private keys are browser-local; only public
-- keys and public configuration ingredients reach the database.

CREATE TABLE wg_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
    gateway_ref TEXT NOT NULL CHECK (char_length(gateway_ref) BETWEEN 1 AND 128),
    endpoint TEXT NOT NULL CHECK (char_length(endpoint) BETWEEN 1 AND 253),
    server_key_fingerprint TEXT NOT NULL DEFAULT '' CHECK (char_length(server_key_fingerprint) <= 128),
    tunnel_pool_v4 TEXT NOT NULL CHECK (tunnel_pool_v4 ~ '^([0-9]{1,3}[.]){3}[0-9]{1,3}/[0-9]{1,2}$'),
    gateway_address_v4 TEXT NOT NULL CHECK (gateway_address_v4 ~ '^([0-9]{1,3}[.]){3}[0-9]{1,3}$'),
    routing_mode TEXT NOT NULL DEFAULT 'perInstance' CHECK (routing_mode IN ('perInstance','shared')),
    return_path TEXT NOT NULL DEFAULT 'routed' CHECK (return_path IN ('routed','snat')),
    ipv6 TEXT NOT NULL DEFAULT 'disabled' CHECK (ipv6 IN ('disabled','enabled')),
    default_route BOOLEAN NOT NULL DEFAULT FALSE,
    dns_mode TEXT NOT NULL DEFAULT 'none' CHECK (dns_mode IN ('none','lab','custom')),
    mtu TEXT NOT NULL DEFAULT 'auto' CHECK (char_length(mtu) <= 8),
    keepalive_seconds INTEGER NOT NULL DEFAULT 0 CHECK (keepalive_seconds BETWEEN 0 AND 300),
    max_active_peers INTEGER NOT NULL DEFAULT 500 CHECK (max_active_peers BETWEEN 1 AND 100000),
    devices_per_user_per_lab INTEGER NOT NULL DEFAULT 2 CHECK (devices_per_user_per_lab BETWEEN 1 AND 10),
    grant_lease_seconds INTEGER NOT NULL DEFAULT 120 CHECK (grant_lease_seconds BETWEEN 30 AND 3600),
    state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','DRAINING','DISABLED')),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE wg_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    instance_id UUID NOT NULL REFERENCES instances(id) ON DELETE CASCADE,
    gateway_id UUID NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
    label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 128),
    public_key TEXT NOT NULL CHECK (char_length(public_key) = 44),
    tunnel_ip TEXT NOT NULL CHECK (tunnel_ip ~ '^([0-9]{1,3}[.]){3}[0-9]{1,3}$'),
    entry_networks JSONB NOT NULL DEFAULT '[]',
    policy_revision INTEGER NOT NULL DEFAULT 0,
    desired_generation BIGINT NOT NULL DEFAULT 1 CHECK (desired_generation >= 1),
    observed_generation BIGINT NOT NULL DEFAULT 0 CHECK (observed_generation >= 0),
    lease_until TIMESTAMPTZ,
    last_handshake TIMESTAMPTZ,
    state TEXT NOT NULL DEFAULT 'ALLOCATING' CHECK (state IN (
        'ALLOCATING','READY_TO_CONFIGURE','AWAITING_HANDSHAKE','RECENT_HANDSHAKE','IDLE',
        'SUSPENDED','REVOKING','REVOKED','EXPIRED','SETUP_FAILED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (gateway_id, public_key),
    -- One tunnel IP per live peer on a gateway.
    UNIQUE (gateway_id, tunnel_ip)
);
CREATE UNIQUE INDEX wg_devices_live_user_instance_uq
    ON wg_devices (user_id, instance_id, label) WHERE state NOT IN ('REVOKED','EXPIRED');
CREATE INDEX wg_devices_instance_idx ON wg_devices (instance_id, state);
CREATE INDEX wg_devices_user_idx ON wg_devices (user_id, state);

-- WireGuard desired-state deliveries to the wg gateway process.
CREATE TABLE wg_delivery_journal (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway_id UUID NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
    revision BIGINT NOT NULL CHECK (revision >= 0),
    owner_epoch BIGINT NOT NULL CHECK (owner_epoch >= 1),
    peer_upserts JSONB NOT NULL DEFAULT '[]',
    peer_withdrawals JSONB NOT NULL DEFAULT '[]',
    acked_at TIMESTAMPTZ,
    applied_at TIMESTAMPTZ,
    failure_code TEXT NOT NULL DEFAULT '' CHECK (char_length(failure_code) <= 64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (gateway_id, revision)
);

-- +goose Down
DROP TABLE IF EXISTS wg_delivery_journal;
DROP TABLE IF EXISTS wg_devices;
DROP TABLE IF EXISTS wg_profiles;
