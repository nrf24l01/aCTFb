-- +goose Up
-- G1/N2: authoritative gateway claims. Collision domains are explicit rather
-- than implied by a broad index. Claims cover the semantics the previous
-- endpoint-level index could not model: shared platform listeners, cluster
-- NodePorts across integrations, edge NAT mappings and worker sockets.

CREATE TABLE gateways (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
    kind TEXT NOT NULL CHECK (kind IN ('application','wireguard')),
    site TEXT NOT NULL DEFAULT 'default' CHECK (char_length(site) BETWEEN 1 AND 128),
    state TEXT NOT NULL DEFAULT 'REGISTERING'
        CHECK (state IN ('REGISTERING','SYNCING','READY','DEGRADED','DRAINING','OFFLINE','REVOKED')),
    advertised_address TEXT NOT NULL DEFAULT '' CHECK (char_length(advertised_address) <= 253),
    capabilities JSONB NOT NULL DEFAULT '{}',
    identity_fingerprint TEXT NOT NULL DEFAULT '' CHECK (char_length(identity_fingerprint) <= 128),
    credential_revision INTEGER NOT NULL DEFAULT 0 CHECK (credential_revision >= 0),
    owner_epoch BIGINT NOT NULL DEFAULT 1 CHECK (owner_epoch >= 1),
    last_heartbeat TIMESTAMPTZ,
    applied_revision BIGINT NOT NULL DEFAULT 0 CHECK (applied_revision >= 0),
    desired_revision BIGINT NOT NULL DEFAULT 0 CHECK (desired_revision >= 0),
    enrolled_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX gateways_kind_state_idx ON gateways (kind, state);

-- Platform listeners: the shared TLS entry points (e.g. TCP/443). One lease
-- per (gateway, listener key); bound/advertised addresses recorded for the
-- collision matrix.
CREATE TABLE gateway_listeners (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway_id UUID NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
    key TEXT NOT NULL CHECK (key ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
    transport TEXT NOT NULL CHECK (transport IN ('tcp','udp')),
    bind_address TEXT NOT NULL DEFAULT '' CHECK (char_length(bind_address) <= 45),
    bind_port INTEGER NOT NULL CHECK (bind_port BETWEEN 1 AND 65535),
    advertised_address TEXT NOT NULL DEFAULT '' CHECK (char_length(advertised_address) <= 253),
    certificate_ref TEXT NOT NULL DEFAULT '' CHECK (char_length(certificate_ref) <= 253),
    reserved_ranges JSONB NOT NULL DEFAULT '[]',
    excluded_ranges JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (gateway_id, key),
    UNIQUE (gateway_id, transport, bind_address, bind_port)
);

-- Route claims: one canonical SNI per (gateway, listener, normalized name).
-- SNI is addressing information and confers no authority; audience policy is
-- enforced on the traffic path separately.
CREATE TABLE gateway_route_claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway_id UUID NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
    listener_key TEXT NOT NULL,
    sni TEXT NOT NULL DEFAULT '' CHECK (char_length(sni) <= 253),
    claim_type TEXT NOT NULL CHECK (claim_type IN ('sni','dedicated_tcp','dedicated_udp','nodeport')),
    collision_domain TEXT NOT NULL CHECK (char_length(collision_domain) BETWEEN 1 AND 128),
    canonical_resource TEXT NOT NULL CHECK (char_length(canonical_resource) BETWEEN 1 AND 253),
    instance_id UUID REFERENCES instances(id) ON DELETE CASCADE,
    node_key TEXT NOT NULL DEFAULT '' CHECK (char_length(node_key) <= 128),
    endpoint_key TEXT NOT NULL DEFAULT '' CHECK (char_length(endpoint_key) <= 128),
    generation BIGINT NOT NULL DEFAULT 1 CHECK (generation >= 1),
    audience TEXT NOT NULL DEFAULT 'internal'
        CHECK (audience IN ('internal','participant-mtls','participant-vpn','public')),
    backend_ref TEXT NOT NULL DEFAULT '' CHECK (char_length(backend_ref) <= 253),
    policy_revision INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','WITHDRAWN','DRAINING')),
    withdrawal_reason TEXT NOT NULL DEFAULT '' CHECK (char_length(withdrawal_reason) <= 200),
    valid_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    released_at TIMESTAMPTZ,
    FOREIGN KEY (gateway_id, listener_key) REFERENCES gateway_listeners (gateway_id, key) ON DELETE CASCADE
);
-- One live SNI claim per (gateway, listener, canonical name): duplicates and
-- cross-listener reassignment of a live name are refused at allocation.
CREATE UNIQUE INDEX gateway_route_claims_sni_live_uq
    ON gateway_route_claims (gateway_id, listener_key, sni)
    WHERE state = 'ACTIVE' AND sni <> '';
-- Site-wide name ownership: the same canonical DNS name cannot be claimed by
-- two gateways (the DNS name points at one site destination). The zone is
-- embedded in the rendered sni, so this is enforced per full name.
CREATE UNIQUE INDEX gateway_route_claims_sni_site_uq
    ON gateway_route_claims (sni)
    WHERE state = 'ACTIVE' AND claim_type = 'sni';
CREATE INDEX gateway_route_claims_instance_idx
    ON gateway_route_claims (instance_id, node_key, endpoint_key, state);

-- Dedicated transport claims (raw TCP / UDP pool slots, NodePorts): typed
-- fields with a per-domain unique live key.
CREATE TABLE gateway_transport_claims (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway_id UUID REFERENCES gateways(id) ON DELETE CASCADE,
    collision_domain TEXT NOT NULL CHECK (char_length(collision_domain) BETWEEN 1 AND 128),
    claim_type TEXT NOT NULL CHECK (claim_type IN ('worker_tcp','nodeport','edge_nat','dedicated_address')),
    transport TEXT NOT NULL CHECK (transport IN ('tcp','udp')),
    bind_address TEXT NOT NULL DEFAULT '' CHECK (char_length(bind_address) <= 45),
    port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
    instance_id UUID REFERENCES instances(id) ON DELETE CASCADE,
    node_key TEXT NOT NULL DEFAULT '' CHECK (char_length(node_key) <= 128),
    endpoint_key TEXT NOT NULL DEFAULT '' CHECK (char_length(endpoint_key) <= 128),
    generation BIGINT NOT NULL DEFAULT 1 CHECK (generation >= 1),
    state TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (state IN ('ACTIVE','WITHDRAWN','DRAINING','QUARANTINED')),
    withdrawal_reason TEXT NOT NULL DEFAULT '' CHECK (char_length(withdrawal_reason) <= 200),
    policy_revision INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    released_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX gateway_transport_claims_live_uq
    ON gateway_transport_claims (collision_domain, claim_type, transport, bind_address, port)
    WHERE state IN ('ACTIVE','DRAINING','QUARANTINED');
CREATE INDEX gateway_transport_claims_instance_idx
    ON gateway_transport_claims (instance_id, node_key, endpoint_key, state);

-- Delivery journal: what the gateway applied, with ACK times and failure
-- codes. A broker ACK is distinct from an applied revision.
CREATE TABLE gateway_delivery_journal (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    gateway_id UUID NOT NULL REFERENCES gateways(id) ON DELETE CASCADE,
    owner_epoch BIGINT NOT NULL CHECK (owner_epoch >= 1),
    base_revision BIGINT NOT NULL CHECK (base_revision >= 0),
    revision BIGINT NOT NULL CHECK (revision >= 0),
    outbox_id UUID,
    changes JSONB NOT NULL DEFAULT '{}',
    acked_at TIMESTAMPTZ,
    applied_at TIMESTAMPTZ,
    failure_code TEXT NOT NULL DEFAULT '' CHECK (char_length(failure_code) <= 64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (gateway_id, revision)
);
CREATE INDEX gateway_delivery_journal_gateway_idx
    ON gateway_delivery_journal (gateway_id, revision);

-- +goose Down
DROP TABLE IF EXISTS gateway_delivery_journal;
DROP TABLE IF EXISTS gateway_transport_claims;
DROP TABLE IF EXISTS gateway_route_claims;
DROP TABLE IF EXISTS gateway_listeners;
DROP TABLE IF EXISTS gateways;
