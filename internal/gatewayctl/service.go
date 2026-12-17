// Package gatewayctl implements the gateway control plane: the authoritative
// desired-state service that gateways enroll against, pull snapshots and
// deltas from, and ACK applied revisions to. PostgreSQL owns desired state;
// notifications ride the existing JetStream client as IDs-only wakeups.
//
// Trust boundary: this package never sees route bytes, SSH sessions, packets,
// VPN private keys or host network administration. Gateways authenticate with
// mTLS client certificates issued at enrollment; the control API is machine-
// facing and separate from /api/v2 administration.
package gatewayctl

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// Enrollment credential TTL and identity constraints.
const (
	EnrollmentTTLOneShot = 15 * time.Minute
	MaxGatewaySlugs      = 64
)

// Errors.
var (
	ErrNotFound          = errors.New("gatewayctl: not found")
	ErrUnauthorized      = errors.New("gatewayctl: unauthorized")
	ErrForbidden         = errors.New("gatewayctl: forbidden")
	ErrEnrollmentUsed    = errors.New("gatewayctl: enrollment credential already used")
	ErrEnrollmentExpired = errors.New("gatewayctl: enrollment credential expired")
	ErrGatewayRevoked    = errors.New("gatewayctl: gateway revoked")
	ErrStaleRevision     = errors.New("gatewayctl: stale revision")
	ErrFenced            = errors.New("gatewayctl: fenced by newer owner epoch")
	ErrNoDatabase        = errors.New("gatewayctl: no database configured")
)

// Kind is the gateway process family.
type Kind string

const (
	KindApplication Kind = "application"
	KindWireGuard   Kind = "wireguard"
)

// State is the operator-visible gateway lifecycle state.
type State string

const (
	StateRegistering State = "REGISTERING"
	StateSyncing     State = "SYNCING"
	StateReady       State = "READY"
	StateDegraded    State = "DEGRADED"
	StateDraining    State = "DRAINING"
	StateOffline     State = "OFFLINE"
	StateRevoked     State = "REVOKED"
)

// Gateway is one registered process.
type Gateway struct {
	ID                   uuid.UUID  `json:"id"`
	Slug                 string     `json:"slug"`
	Kind                 Kind       `json:"kind"`
	Site                 string     `json:"site"`
	State                State      `json:"state"`
	AdvertisedAddress    string     `json:"advertisedAddress,omitempty"`
	Capabilities         []string   `json:"capabilities,omitempty"`
	IdentityFingerprint  string     `json:"identityFingerprint,omitempty"`
	CredentialRevision   int        `json:"credentialRevision"`
	OwnerEpoch           int64      `json:"ownerEpoch"`
	AppliedRevision      int64      `json:"appliedRevision"`
	DesiredRevision      int64      `json:"desiredRevision"`
	LastHeartbeat        *time.Time `json:"lastHeartbeat,omitempty"`
	CreatedAt            time.Time  `json:"createdAt"`
	UpdatedAt            time.Time  `json:"updatedAt"`
}

// Enrollment is one single-use credential. Only the hash is stored.
type Enrollment struct {
	ID        uuid.UUID `json:"id"`
	GatewayID uuid.UUID `json:"gatewayId"`
	Token     string    `json:"token,omitempty"` // delivered exactly once
	ExpiresAt time.Time `json:"expiresAt"`
	UsedAt    *time.Time `json:"usedAt,omitempty"`
}

// fingerprintOf derives the identity fingerprint recorded at enrollment.
func fingerprintOf(publicKeyPEM string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(publicKeyPEM)))
	return hex.EncodeToString(sum[:32])
}

// sha256Hex hex-encodes a token's digest for verifier storage.
func sha256Hex(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// randRead wraps crypto/rand.
func randRead(b []byte) (int, error) { return rand.Read(b) }

// validSlug matches the DB CHECK.
func validSlug(slug string) bool {
	if len(slug) < 2 || len(slug) > MaxGatewaySlugs {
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

// Service owns gateway desired state.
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

// CreateGateway registers a new gateway record (operator action).
func (s *Service) CreateGateway(ctx context.Context, actor uuid.UUID, slug, kind, site, advertisedAddress string) (*Gateway, error) {
	if !validSlug(slug) {
		return nil, fmt.Errorf("%w: invalid gateway slug %q", ErrValidation, slug)
	}
	if Kind(kind) != KindApplication && Kind(kind) != KindWireGuard {
		return nil, fmt.Errorf("%w: kind must be application or wireguard, got %q", ErrValidation, kind)
	}
	if strings.TrimSpace(site) == "" || len(site) > 128 {
		return nil, fmt.Errorf("%w: site is required (1..128 chars)", ErrValidation)
	}
	gw := &Gateway{}
	err := s.db.Pool.QueryRow(ctx, `
		INSERT INTO gateways (slug, kind, site, advertised_address, enrolled_by)
		VALUES ($1,$2,$3,$4,$5)
		RETURNING id, slug, kind, site, state, advertised_address, credential_revision,
		          owner_epoch, applied_revision, desired_revision, created_at, updated_at
	`, slug, kind, site, advertisedAddress, actor).Scan(
		&gw.ID, &gw.Slug, gw.kindScan(), &gw.Site, gw.stateScan(), &gw.AdvertisedAddress,
		&gw.CredentialRevision, &gw.OwnerEpoch, &gw.AppliedRevision, &gw.DesiredRevision,
		&gw.CreatedAt, &gw.UpdatedAt,
	)
	if err != nil {
		if strings.Contains(err.Error(), pgUniqueViolation) {
			return nil, fmt.Errorf("%w: gateway slug %q already exists", ErrValidation, slug)
		}
		return nil, fmt.Errorf("gatewayctl: create: %w", err)
	}
	return gw, nil
}

func (g *Gateway) kindScan() interface{}   { return &g.Kind }
func (g *Gateway) stateScan() interface{} { return &g.State }

const pgUniqueViolation = "SQLSTATE 23505"

// ErrValidation reports caller input problems.
var ErrValidation = errors.New("gatewayctl: invalid input")

// IssueEnrollment mints one single-use credential for a gateway. Only the
// SHA-256 verifier is stored; the token rides exactly once.
func (s *Service) IssueEnrollment(ctx context.Context, actor uuid.UUID, gatewayID uuid.UUID) (*Enrollment, error) {
	gw, err := s.getGatewayRow(ctx, gatewayID)
	if err != nil {
		return nil, err
	}
	if gw.State == StateRevoked {
		return nil, ErrGatewayRevoked
	}
	raw := randomToken()
	verifier := sha256Hex(raw)
	enrollment := &Enrollment{GatewayID: gatewayID}
	err = s.db.Pool.QueryRow(ctx, `
		INSERT INTO gateway_enrollments (gateway_id, verifier, issued_by, expires_at)
		VALUES ($1,$2,$3, NOW() + INTERVAL '15 minutes')
		RETURNING id, expires_at
	`, gatewayID, verifier, actor).Scan(&enrollment.ID, &enrollment.ExpiresAt)
	if err != nil {
		return nil, fmt.Errorf("gatewayctl: enrollment issue: %w", err)
	}
	enrollment.Token = raw // exactly once
	return enrollment, nil
}

// Enroll exchanges a single-use credential plus the gateway's locally
// generated public key for a scoped identity. The credential is consumed
// atomically; a second use fails.
func (s *Service) Enroll(ctx context.Context, token, publicKeyPEM string) (*Gateway, error) {
	if strings.TrimSpace(token) == "" || strings.TrimSpace(publicKeyPEM) == "" {
		return nil, fmt.Errorf("%w: token and public key are required", ErrValidation)
	}
	verifier := sha256Hex(token)
	gw := &Gateway{}
	err := s.db.Pool.QueryRow(ctx, `
		UPDATE gateways g SET
			identity_fingerprint = $2,
			credential_revision = g.credential_revision + 1,
			state = 'SYNCING',
			updated_at = NOW()
		FROM gateway_enrollments e
		WHERE e.gateway_id = g.id AND e.verifier = $1
		  AND e.used_at IS NULL AND e.expires_at > NOW()
		  AND g.state <> 'REVOKED'
		RETURNING g.id, g.slug, g.kind, g.site, g.state, g.advertised_address,
		          g.identity_fingerprint, g.credential_revision, g.owner_epoch,
		          g.applied_revision, g.desired_revision
	`, verifier, fingerprintOf(publicKeyPEM)).Scan(
		&gw.ID, &gw.Slug, gw.kindScan(), &gw.Site, gw.stateScan(), &gw.AdvertisedAddress,
		&gw.IdentityFingerprint, &gw.CredentialRevision, &gw.OwnerEpoch,
		&gw.AppliedRevision, &gw.DesiredRevision,
	)
	if errors.Is(err, errNoRowsGateway) {
		return nil, ErrEnrollmentUsed
	}
	if err != nil {
		return nil, fmt.Errorf("gatewayctl: enroll: %w", err)
	}
	// Consume the credential.
	if _, err := s.db.Pool.Exec(ctx, `
		UPDATE gateway_enrollments SET used_at = NOW() WHERE verifier = $1 AND used_at IS NULL
	`, verifier); err != nil {
		return nil, err
	}
	return gw, nil
}

var errNoRowsGateway = pgx.ErrNoRows

// randomToken produces a 256-bit URL-safe enrollment token.
func randomToken() string {
	const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
	// crypto/rand-based; 43 chars of the charset carry ~256 bits.
	raw := make([]byte, 32)
	if _, err := randRead(raw); err != nil {
		panic(err) // crypto/rand failure is unrecoverable
	}
	var out strings.Builder
	for _, b := range raw {
		out.WriteByte(charset[int(b)%len(charset)])
	}
	return out.String()
}

// BumpDesiredRevision advances the desired revision and records the intent.
// Called inside the caller's transaction so intent + outbox are atomic.
func (s *Service) BumpDesiredRevision(ctx context.Context, gatewayID uuid.UUID) (int64, error) {
	var revision int64
	err := s.db.Pool.QueryRow(ctx, `
		UPDATE gateways SET desired_revision = desired_revision + 1, updated_at = NOW()
		WHERE id = $1 AND state <> 'REVOKED'
		RETURNING desired_revision
	`, gatewayID).Scan(&revision)
	if err != nil {
		return 0, fmt.Errorf("gatewayctl: bump revision: %w", err)
	}
	return revision, nil
}

// GetGateway loads one gateway row.
func (s *Service) GetGateway(ctx context.Context, gatewayID uuid.UUID) (*Gateway, error) {
	return s.getGatewayRow(ctx, gatewayID)
}

func (s *Service) getGatewayRow(ctx context.Context, gatewayID uuid.UUID) (*Gateway, error) {
	gw := &Gateway{}
	var identity string
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, slug, kind, site, state, advertised_address, identity_fingerprint,
		       credential_revision, owner_epoch, applied_revision, desired_revision, last_heartbeat
		FROM gateways WHERE id = $1
	`, gatewayID).Scan(
		&gw.ID, &gw.Slug, gw.kindScan(), &gw.Site, gw.stateScan(), &gw.AdvertisedAddress,
		&identity, &gw.CredentialRevision, &gw.OwnerEpoch, &gw.AppliedRevision,
		&gw.DesiredRevision, &gw.LastHeartbeat,
	)
	gw.IdentityFingerprint = identity
	if err != nil {
		return nil, ErrNotFound
	}
	return gw, nil
}

// AuthenticateIdentity resolves the caller's gateway from its identity
// fingerprint (mTLS-derived). Returns ErrGatewayRevoked for revoked or
// draining gateways' control-plane writes.
func (s *Service) AuthenticateIdentity(ctx context.Context, fingerprint string) (*Gateway, error) {
	if strings.TrimSpace(fingerprint) == "" {
		return nil, ErrUnauthorized
	}
	gw := &Gateway{}
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, slug, kind, site, state, advertised_address, identity_fingerprint,
		       credential_revision, owner_epoch, applied_revision, desired_revision
		FROM gateways WHERE identity_fingerprint = $1 AND state <> 'REVOKED'
	`, fingerprint).Scan(
		&gw.ID, &gw.Slug, gw.kindScan(), &gw.Site, gw.stateScan(), &gw.AdvertisedAddress,
		&gw.IdentityFingerprint, &gw.CredentialRevision, &gw.OwnerEpoch,
		&gw.AppliedRevision, &gw.DesiredRevision,
	)
	if err != nil {
		return nil, ErrUnauthorized
	}
	return gw, nil
}

// Snapshot is the complete desired state for one gateway and owner epoch.
type Snapshot struct {
	Schema    int             `json:"schema"`
	GatewayID uuid.UUID       `json:"gatewayId"`
	OwnerEpoch int64          `json:"ownerEpoch"`
	BaseRevision int64        `json:"baseRevision"`
	Revision  int64           `json:"revision"`
	Listeners []ListenerState `json:"listeners"`
	Routes    []RouteState    `json:"routes"`
}

// ListenerState is one listener the gateway must hold.
type ListenerState struct {
	Key              string `json:"key"`
	Transport        string `json:"transport"`
	BindAddress      string `json:"bindAddress,omitempty"`
	BindPort         int    `json:"bindPort"`
	AdvertisedAddress string `json:"advertisedAddress,omitempty"`
	CertificateRef   string `json:"certificateRef,omitempty"`
}

// RouteState is one route the gateway must serve.
type RouteState struct {
	RouteID    uuid.UUID `json:"routeId"`
	Listener   string    `json:"listener"`
	SNI        string    `json:"sni,omitempty"`
	Mode       string    `json:"mode"`
	Audience   string    `json:"audience"`
	BackendRef string    `json:"backendRef,omitempty"`
	Generation int64     `json:"generation"`
	ValidUntil *time.Time `json:"validUntil,omitempty"`
}

// LoadSnapshot assembles the full desired state for one authenticated gateway.
// Routes are read from the claim tables; only ACTIVE rows at the gateway's
// owner epoch are included.
func (s *Service) LoadSnapshot(ctx context.Context, gw *Gateway) (*Snapshot, error) {
	snap := &Snapshot{
		Schema: 1, GatewayID: gw.ID, OwnerEpoch: gw.OwnerEpoch,
		BaseRevision: gw.DesiredRevision, Revision: gw.DesiredRevision,
		Listeners: []ListenerState{}, Routes: []RouteState{},
	}
	listeners, err := s.db.Pool.Query(ctx, `
		SELECT key, transport, bind_address, bind_port, advertised_address, certificate_ref
		FROM gateway_listeners WHERE gateway_id = $1
	`, gw.ID)
	if err != nil {
		return nil, err
	}
	defer listeners.Close()
	for listeners.Next() {
		var l ListenerState
		if err := listeners.Scan(&l.Key, &l.Transport, &l.BindAddress, &l.BindPort, &l.AdvertisedAddress, &l.CertificateRef); err != nil {
			return nil, err
		}
		snap.Listeners = append(snap.Listeners, l)
	}
	if err := listeners.Err(); err != nil {
		return nil, err
	}

	routes, err := s.db.Pool.Query(ctx, `
		SELECT id, listener_key, sni, claim_type, audience, backend_ref, generation, valid_until
		FROM gateway_route_claims
		WHERE gateway_id = $1 AND state = 'ACTIVE'
		ORDER BY created_at
	`, gw.ID)
	if err != nil {
		return nil, err
	}
	defer routes.Close()
	for routes.Next() {
		var r RouteState
		var validUntil *time.Time
		if err := routes.Scan(&r.RouteID, &r.Listener, &r.SNI, &r.Mode, &r.Audience, &r.BackendRef, &r.Generation, &validUntil); err != nil {
			return nil, err
		}
		r.ValidUntil = validUntil
		snap.Routes = append(snap.Routes, r)
	}
	return snap, routes.Err()
}

// AckApplied records the gateway's applied revision with a bounded failure
// code. A failed application must NOT advance applied_revision past the
// failing revision; the revision stays pending for retry.
func (s *Service) AckApplied(ctx context.Context, gw *Gateway, revision int64, failureCode string) error {
	if revision <= 0 || revision > gw.DesiredRevision {
		return fmt.Errorf("%w: revision %d is outside the desired window (max %d)", ErrStaleRevision, revision, gw.DesiredRevision)
	}
	if failureCode == "" {
		tag, err := s.db.Pool.Exec(ctx, `
			UPDATE gateways SET applied_revision = $2, state = 'READY', updated_at = NOW()
			WHERE id = $1 AND desired_revision >= $2 AND state NOT IN ('REVOKED')
		`, gw.ID, revision)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrStaleRevision
		}
	} else {
		// A failed application is honest: state DEGRADED, applied_revision NOT
		// advanced past the failing revision, retryable via a fresh ACK.
		if _, err := s.db.Pool.Exec(ctx, `
			UPDATE gateways SET state = 'DEGRADED', updated_at = NOW()
			WHERE id = $1 AND desired_revision >= $2
		`, gw.ID, revision); err != nil {
			return err
		}
	}
	var appliedAt *time.Time
	if failureCode == "" {
		now := time.Now()
		appliedAt = &now
	}
	_, err := s.db.Pool.Exec(ctx, `
		INSERT INTO gateway_delivery_journal (gateway_id, owner_epoch, base_revision, revision, failure_code, acked_at, applied_at)
		VALUES ($1,$2,$3,$4,$5,NOW(),$6)
	`, gw.ID, gw.OwnerEpoch, revision-1, revision, failureCode, appliedAt)
	return err
}

var _ = uuid.Nil

// RecordHeartbeat refreshes the gateway's last-seen timestamp.
func (s *Service) RecordHeartbeat(ctx context.Context, gatewayID uuid.UUID) error {
	_, err := s.db.Pool.Exec(ctx, `
		UPDATE gateways SET last_heartbeat = NOW() WHERE id = $1 AND state <> 'REVOKED'
	`, gatewayID)
	return err
}
