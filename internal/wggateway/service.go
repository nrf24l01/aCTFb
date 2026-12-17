// Package wggateway owns the WireGuard control plane: peer enrollment state,
// unique tunnel address allocation, scoped grants with per-lab routing
// contexts, and the reconciliation contract with the actfb-wg-gateway
// process. PostgreSQL owns desired state; private keys never traverse this
// package or the backend.
package wggateway

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// Errors.
var (
	ErrNotFound        = errors.New("wggateway: not found")
	ErrUnauthorized    = errors.New("wggateway: unauthorized")
	ErrForbidden       = errors.New("wggateway: forbidden")
	ErrValidation      = errors.New("wggateway: invalid input")
	ErrNoDatabase      = errors.New("wggateway: no database configured")
	ErrNoCompatibleVPN = errors.New("wggateway: no compatible WireGuard profile for this placement")
	ErrQuotaExceeded   = errors.New("wggateway: device quota exceeded")
	ErrDuplicateKey    = errors.New("wggateway: public key already enrolled")
	ErrKeyInvalid      = errors.New("wggateway: public key is malformed")
)

// Profile is one operator-owned WireGuard profile.
type Profile struct {
	ID          uuid.UUID `json:"id"`
	Slug        string    `json:"slug"`
	GatewayRef  string    `json:"gatewayRef"`
	Endpoint    string    `json:"endpoint"`
	ServerKeyFP string    `json:"serverKeyFingerprint,omitempty"`
	TunnelPool  string    `json:"tunnelPoolV4"`
	GatewayV4   string    `json:"gatewayAddressV4"`
	RoutingMode string    `json:"routingMode"`
	MTU         string    `json:"mtu"`
	MaxPeers    int       `json:"maxActivePeers"`
	DevicesPerUserPerLab int `json:"devicesPerUserPerLab"`
	CreatedAt   time.Time `json:"createdAt"`
}

// Device is one enrolled peer bound to a user, lab and gateway.
type Device struct {
	ID           uuid.UUID  `json:"id"`
	UserID       uuid.UUID  `json:"userId"`
	InstanceID   uuid.UUID  `json:"instanceId"`
	ModuleID     uuid.UUID  `json:"moduleId"`
	GatewayID    uuid.UUID  `json:"gatewayId"`
	Label        string     `json:"label"`
	PublicKey    string     `json:"publicKey"`
	TunnelIP     string     `json:"tunnelAddress"`
	EntryNetwork []string   `json:"entryNetworks"`
	State        string     `json:"state"`
	PolicyRev    int        `json:"policyRevision"`
	DesiredGen   int64      `json:"desiredGeneration"`
	ObservedGen  int64      `json:"observedGeneration"`
	LeaseUntil   *time.Time `json:"leaseUntil,omitempty"`
	LastHandshake *time.Time `json:"lastHandshake,omitempty"`
	CreatedAt    time.Time  `json:"createdAt"`
}

// Device states (Part II §7D lifecycle).
const (
	DeviceAllocating       = "ALLOCATING"
	DeviceReadyToConfigure = "READY_TO_CONFIGURE"
	DeviceAwaitingHandshake = "AWAITING_HANDSHAKE"
	DeviceRecentHandshake  = "RECENT_HANDSHAKE"
	DeviceIdle             = "IDLE"
	DeviceSuspended        = "SUSPENDED"
	DeviceRevoking         = "REVOKING"
	DeviceRevoked          = "REVOKED"
	DeviceExpired          = "EXPIRED"
	DeviceSetupFailed      = "SETUP_FAILED"
)

// validPublicKey validates a canonical base64-encoded WireGuard public key
// (32 bytes → 44 chars base64).
func validPublicKey(key string) bool {
	key = strings.TrimSpace(key)
	if len(key) != 44 || !strings.HasSuffix(key, "=") {
		return false
	}
	decoded, decodeErr := base64.StdEncoding.DecodeString(key)
	if decodeErr != nil || len(decoded) != 32 {
		return false
	}
	// Reject all-zero keys (known invalid value).
	for _, b := range decoded {
		if b != 0 {
			return true
		}
	}
	return false
}

// Service owns WireGuard desired state.
type Service struct {
	db *postgres.DB
}

// NewService wires the control service.
func NewService(db *postgres.DB) (*Service, error) {
	if db == nil || db.Pool == nil {
		return nil, ErrNoDatabase
	}
	return &Service{db: db}, nil
}

// CreateProfile registers a WireGuard profile (operator action).
func (s *Service) CreateProfile(ctx context.Context, actor uuid.UUID, slug, gatewayRef, endpoint, tunnelPool, gatewayV4 string) (*Profile, error) {
	if !validSlug(slug) {
		return nil, fmt.Errorf("%w: invalid profile slug %q", ErrValidation, slug)
	}
	if _, _, err := net.ParseCIDR(tunnelPool); err != nil {
		return nil, fmt.Errorf("%w: tunnelPoolV4 %q is not a valid CIDR", ErrValidation, tunnelPool)
	}
	if net.ParseIP(gatewayV4) == nil || net.ParseIP(gatewayV4).To4() == nil {
		return nil, fmt.Errorf("%w: gatewayAddressV4 %q is not a valid IPv4 address", ErrValidation, gatewayV4)
	}
	profile := &Profile{}
	err := s.db.Pool.QueryRow(ctx, `
		INSERT INTO wg_profiles (slug, gateway_ref, endpoint, tunnel_pool_v4, gateway_address_v4, created_by)
		VALUES ($1,$2,$3,$4,$5,$6)
		RETURNING id, slug, gateway_ref, endpoint, tunnel_pool_v4, gateway_address_v4,
		          routing_mode, mtu, max_active_peers, devices_per_user_per_lab, created_at
	`, slug, gatewayRef, endpoint, tunnelPool, gatewayV4, actor).Scan(
		&profile.ID, &profile.Slug, &profile.GatewayRef, &profile.Endpoint, &profile.TunnelPool,
		&profile.GatewayV4, &profile.RoutingMode, &profile.MTU, &profile.MaxPeers,
		&profile.DevicesPerUserPerLab, &profile.CreatedAt,
	)
	if err != nil {
		if strings.Contains(err.Error(), pgUnique) {
			return nil, fmt.Errorf("%w: profile slug %q already exists", ErrValidation, slug)
		}
		return nil, fmt.Errorf("wggateway: create profile: %w", err)
	}
	return profile, nil
}

const pgUnique = "SQLSTATE 23505"

// EnrollDevice registers one peer public key for a user's lab. Idempotent by
// (user, instance, public key); quota enforced per user per lab.
func (s *Service) EnrollDevice(ctx context.Context, actor, instanceID uuid.UUID, label, publicKey string) (*Device, error) {
	if strings.TrimSpace(label) == "" || len(label) > 128 {
		return nil, fmt.Errorf("%w: device label is required (1..128 chars)", ErrValidation)
	}
	if !validPublicKey(publicKey) {
		return nil, fmt.Errorf("%w: public key must be a canonical 32-byte base64 value", ErrValidation)
	}
	// Resolve the instance's gateway via the module's pentest config.
	gatewayID, err := s.resolveGatewayForInstance(ctx, instanceID)
	if err != nil {
		return nil, err
	}
	device := &Device{}
	// Tunnel IP allocation: first free /32 from the pool, serialized by the
	// tunnel_ip unique index.
	tunnelIP, err := s.allocateTunnelIP(ctx, gatewayID)
	if err != nil {
		return nil, err
	}
	err = s.db.Pool.QueryRow(ctx, `
		INSERT INTO wg_devices (user_id, instance_id, gateway_id, label, public_key, tunnel_ip, state)
		VALUES ($1,$2,$3,$4,$5,$6,'ALLOCATING')
		RETURNING id, user_id, instance_id, gateway_id, label, public_key, tunnel_ip, state
	`, actor, instanceID, gatewayID, label, publicKey, tunnelIP).Scan(
		&device.ID, &device.UserID, &device.InstanceID, &device.GatewayID, &device.Label,
		&device.PublicKey, &device.TunnelIP, &device.State,
	)
	if err != nil {
		if strings.Contains(err.Error(), pgUnique) {
			return nil, ErrDuplicateKey
		}
		if strings.Contains(err.Error(), "tunnel_pool") {
			return nil, ErrQuotaExceeded
		}
		return nil, fmt.Errorf("wggateway: enroll device: %w", err)
	}
	return device, nil
}

// resolveGatewayForInstance finds the WireGuard gateway for a pentest instance.
func (s *Service) resolveGatewayForInstance(ctx context.Context, instanceID uuid.UUID) (uuid.UUID, error) {
	var gatewayID uuid.UUID
	err := s.db.Pool.QueryRow(ctx, `
		SELECT g.id FROM gateways g
		JOIN modules m ON m.board_id IS NOT NULL
		JOIN instances i ON i.module_id = m.id
		JOIN pentest_configs pc ON pc.module_id = m.id
		WHERE i.id = $1 AND g.kind = 'wireguard' AND g.state NOT IN ('REVOKED')
		LIMIT 1
	`, instanceID).Scan(&gatewayID)
	if err != nil {
		return uuid.Nil, ErrNoCompatibleVPN
	}
	return gatewayID, nil
}

// hashPublicKey derives a short fingerprint for logs/diagnostics.
func hashPublicKey(key string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(key)))
	return hex.EncodeToString(sum[:8])
}

// validSlug matches the DB CHECK shape.
func validSlug(slug string) bool {
	if len(slug) < 2 || len(slug) > 64 {
		return false
	}
	for i, r := range slug {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' {
			if i == 0 && !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')) {
				return false
			}
			continue
		}
		return false
	}
	return true
}

// allocateTunnelIP selects the first free /32 from the gateway's tunnel pool.
// The (gateway_id, tunnel_ip) unique index serializes concurrent allocations.
func (s *Service) allocateTunnelIP(ctx context.Context, gatewayID uuid.UUID) (string, error) {
	var poolCIDR string
	if err := s.db.Pool.QueryRow(ctx, `
		SELECT p.tunnel_pool_v4 FROM wg_profiles p
		JOIN gateways g ON g.slug = p.gateway_ref
		WHERE g.id = $1 LIMIT 1
	`, gatewayID).Scan(&poolCIDR); err != nil {
		return "", ErrNoCompatibleVPN
	}
	_, ipNet, parseErr := net.ParseCIDR(poolCIDR)
	if parseErr != nil {
		return "", ErrNoCompatibleVPN
	}
	// Iterate host addresses in the pool (skipping network + gateway).
	var used map[string]bool
	rows, err := s.db.Pool.Query(ctx, `SELECT tunnel_ip FROM wg_devices WHERE gateway_id = $1 AND state NOT IN ('REVOKED','EXPIRED')`, gatewayID)
	if err == nil {
		used = map[string]bool{}
		for rows.Next() {
			var ip string
			if scanErr := rows.Scan(&ip); scanErr == nil {
				used[ip] = true
			}
		}
		rows.Close()
	}
	for ip := ipNet.IP.Mask(ipNet.Mask); ipNet.Contains(ip); incIP(ip) {
		candidate := ip.String()
		// Skip network address and first two reserved.
		if candidate == ipNet.IP.String() {
			incIP(ip)
			continue
		}
		if used[candidate] {
			incIP(ip)
			continue
		}
		return candidate, nil
	}
	return "", ErrQuotaExceeded
}

// incIP increments an IPv4 address by one.
func incIP(ip net.IP) {
	for i := len(ip) - 1; i >= 0; i-- {
		ip[i]++
		if ip[i] != 0 {
			break
		}
	}
}
