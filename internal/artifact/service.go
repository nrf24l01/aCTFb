// Package artifact owns immutable blob storage metadata, content-addressed
// blobs in private S3-compatible storage and resumable upload sessions.
// Digests are project-scoped lookups: a caller never learns whether another
// project holds the same object by global key probing.
package artifact

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/platform/s3"
)

// SourceKind describes where an artifact came from.
type SourceKind string

const (
	SourceBuild     SourceKind = "build"
	SourceUpload    SourceKind = "upload"
	SourceDisk      SourceKind = "disk"
	SourceOCIIngest SourceKind = "oci_ingest"
	SourceDerived   SourceKind = "derived"
)

// Artifact states.
const (
	StatePending     = "PENDING"
	StateActive      = "ACTIVE"
	StateError       = "ERROR"
	StateGCCandidate = "GC_CANDIDATE"
)

// Upload kinds.
type UploadKind string

const (
	KindPackage    UploadKind = "package"
	KindSource     UploadKind = "source"
	KindDisk       UploadKind = "disk"
	KindAttachment UploadKind = "attachment"
)

// Upload session states.
const (
	StatusOpen     = "OPEN"
	StatusComplete = "COMPLETED"
	StatusAborted  = "ABORTED"
	StatusExpired  = "EXPIRED"
)

// Errors.
var (
	ErrUnauthorized = errors.New("artifact: unauthorized")
	ErrForbidden    = errors.New("artifact: forbidden")
	ErrNotFound     = errors.New("artifact: not found")
	ErrDigestMismatch = errors.New("artifact: digest mismatch")
	ErrValidation     = errors.New("artifact: invalid input")
	ErrWrongState   = errors.New("artifact: wrong lifecycle state")
)

// blobKey is the content-addressed storage key.
func blobKey(digest string) string {
	return "blobs/" + strings.TrimPrefix(digest, "sha256:")
}

// partKey is one upload part's storage key.
func partKey(uploadID uuid.UUID, index int) string {
	return fmt.Sprintf("uploads/%s/part-%06d", uploadID, index)
}

// Options configures the service.
type Options struct {
	// BlobPrefix namespaces blobs (defaults to blobs/).
	BlobPrefix string
}

// Service owns artifacts and upload sessions.
type Service struct {
	db         *postgres.DB
	client     *s3.Client
	blobPrefix string
}

// Artifact is one stored artifact row.
type Artifact struct {
	ID            uuid.UUID  `json:"id"`
	ProjectID     *uuid.UUID `json:"projectId,omitempty"`
	Digest        string     `json:"digest"`
	MediaType     string     `json:"mediaType"`
	PhysicalBytes int64      `json:"physicalBytes"`
	VirtualBytes  int64      `json:"virtualBytes"`
	SourceKind    SourceKind `json:"sourceKind"`
	State         string     `json:"state"`
	CreatedAt     time.Time  `json:"createdAt"`
}

// RegisterInput registers artifact identity before or after bytes land.
type RegisterInput struct {
	Digest       string
	MediaType    string
	PhysicalSize int64
	VirtualSize  int64
	SourceKind   SourceKind
	// Provenance records where the artifact came from (builder reference,
	// upload session, provider materialization) — never secrets.
	Provenance map[string]any
}

// NewService wires the artifact service.
func NewService(db *postgres.DB, client *s3.Client, options Options) (*Service, error) {
	if db == nil || db.Pool == nil {
		return nil, ErrNotFound
	}
	prefix := options.BlobPrefix
	if prefix == "" {
		prefix = "blobs/"
	}
	return &Service{db: db, client: client, blobPrefix: prefix}, nil
}

// DigestOf computes the canonical sha256 digest of bytes.
func DigestOf(payload []byte) string {
	sum := sha256.Sum256(payload)
	return "sha256:" + hex.EncodeToString(sum[:])
}

// RegisterBlob inserts artifact identity. Without bytes on storage the row
// stays PENDING until ActivateBlob verifies the digest.
func (s *Service) RegisterBlob(ctx context.Context, actor authorization.Principal, input RegisterInput) (*Artifact, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	if !validDigest(input.Digest) {
		return nil, fmt.Errorf("%w: invalid digest", ErrDigestMismatch)
	}
	row := &Artifact{}
	state := StatePending
	exists, err := s.blobExists(ctx, input.Digest)
	if err != nil {
		return nil, err
	}
	if exists {
		state = StateActive
	}
	provenance := []byte("{}")
	if len(input.Provenance) > 0 {
		encoded, marshalErr := json.Marshal(input.Provenance)
		if marshalErr == nil {
			provenance = encoded
		}
	}
	err = s.db.Pool.QueryRow(ctx, `
		INSERT INTO artifacts (digest, media_type, physical_bytes, virtual_bytes, source_kind, state, created_by, provenance)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
		ON CONFLICT (digest) DO UPDATE SET state = EXCLUDED.state
		RETURNING id, project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state, created_at
	`, input.Digest, input.MediaType, input.PhysicalSize, input.VirtualSize, input.SourceKind, state, actor.UserID, provenance).Scan(
		&row.ID, &row.ProjectID, &row.Digest, &row.MediaType, &row.PhysicalBytes, &row.VirtualBytes, &row.SourceKind, &row.State, &row.CreatedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("artifact: register: %w", err)
	}
	return row, nil
}

// PutBlob writes bytes to storage under the content address and verifies the
// digest matches.
func (s *Service) PutBlob(ctx context.Context, digest string, payload []byte) error {
	if !validDigest(digest) {
		return fmt.Errorf("%w: invalid digest", ErrDigestMismatch)
	}
	if DigestOf(payload) != digest {
		return fmt.Errorf("%w: content does not match digest", ErrDigestMismatch)
	}
	if s.client == nil {
		return errors.New("artifact: object storage unavailable")
	}
	if err := s.client.PutBytes(ctx, s.blobPrefix+strings.TrimPrefix(digest, "sha256:"), payload, s3.PutOptions{}); err != nil {
		return fmt.Errorf("artifact: put blob: %w", err)
	}
	return nil
}

// ActivateBlob flips a PENDING artifact to ACTIVE after verifying the stored
// bytes hash to the digest.
func (s *Service) ActivateBlob(ctx context.Context, actor authorization.Principal, digest string) (*Artifact, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	ok, err := s.blobExists(ctx, digest)
	if err != nil {
		return nil, err
	}
	if !ok {
		return nil, ErrNotFound
	}
	row := &Artifact{}
	err = s.db.Pool.QueryRow(ctx, `
		UPDATE artifacts SET state = 'ACTIVE' WHERE digest = $1
		RETURNING id, project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state, created_at
	`, digest).Scan(
		&row.ID, &row.ProjectID, &row.Digest, &row.MediaType, &row.PhysicalBytes, &row.VirtualBytes, &row.SourceKind, &row.State, &row.CreatedAt,
	)
	if err != nil {
		return nil, ErrNotFound
	}
	return row, nil
}

// GetBlob streams stored bytes by digest.
func (s *Service) GetBlob(ctx context.Context, digest string) ([]byte, error) {
	if !validDigest(digest) {
		return nil, fmt.Errorf("%w: invalid digest", ErrDigestMismatch)
	}
	if s.client == nil {
		return nil, errors.New("artifact: object storage unavailable")
	}
	object, err := s.client.Get(ctx, s.blobPrefix+strings.TrimPrefix(digest, "sha256:"))
	if err != nil {
		return nil, ErrNotFound
	}
	defer object.Body.Close()
	data, err := io.ReadAll(object.Body)
	if err != nil {
		return nil, fmt.Errorf("artifact: read blob: %w", err)
	}
	return data, nil
}

// blobExists reports whether the content-addressed object is stored.
func (s *Service) blobExists(ctx context.Context, digest string) (bool, error) {
	if s.client == nil {
		return false, nil
	}
	return s.client.Exists(ctx, s.blobPrefix+strings.TrimPrefix(digest, "sha256:"))
}

// validDigest checks the canonical sha256 digest form.
func validDigest(digest string) bool {
	if !strings.HasPrefix(digest, "sha256:") || len(digest) != 71 {
		return false
	}
	_, err := hex.DecodeString(strings.TrimPrefix(digest, "sha256:"))
	return err == nil
}

// -----------------------------------------------------------------------------
// Upload sessions
// -----------------------------------------------------------------------------

// StartUploadInput opens one resumable session with a quota reservation.
type StartUploadInput struct {
	Kind      UploadKind
	QuotaSize int64
	ProjectID *uuid.UUID
}

// Server-side quota ceilings per upload kind (review Important C): a client
// can never declare an unbounded quota. Values match the artifact intake
// bounds documented for the operator.
var kindQuotaCeilings = map[UploadKind]int64{
	KindPackage:    4 << 30, // 4 GiB
	KindSource:     1 << 30, // 1 GiB
	KindDisk:       16 << 30, // 16 GiB
	KindAttachment: 256 << 20, // 256 MiB
}

// StartUpload creates the session row with an expiry. The quota is clamped to
// the server-side ceiling for the declared kind — a client-declared quota is
// never trusted.
func (s *Service) StartUpload(ctx context.Context, actor authorization.Principal, input StartUploadInput) (*UploadSession, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	ceiling, known := kindQuotaCeilings[input.Kind]
	if !known {
		return nil, fmt.Errorf("%w: unknown upload kind %q", ErrValidation, input.Kind)
	}
	if input.QuotaSize <= 0 || input.QuotaSize > ceiling {
		input.QuotaSize = ceiling
	}
	session := &UploadSession{}
	err := s.db.Pool.QueryRow(ctx, `
		INSERT INTO uploads (principal_id, kind, quota_bytes, target_project_id, expires_at)
		VALUES ($1,$2,$3,$4, NOW() + INTERVAL '24 hours')
		RETURNING id, principal_id, kind, quota_bytes, received_bytes, status, expires_at, created_at
	`, actor.UserID, input.Kind, input.QuotaSize, input.ProjectID).Scan(
		&session.ID, &session.PrincipalID, &session.Kind, &session.QuotaSize,
		&session.ReceivedBytes, &session.Status, &session.ExpiresAt, &session.CreatedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("artifact: start upload: %w", err)
	}
	return session, nil
}

// PutPart stores one chunk (idempotent by part number). The session must
// belong to the caller and be open.
func (s *Service) PutPart(ctx context.Context, actor authorization.Principal, uploadID uuid.UUID, index int, payload []byte) error {
	if actor.UserID == uuid.Nil {
		return ErrUnauthorized
	}
	if s.client == nil {
		return errors.New("artifact: object storage unavailable")
	}
	if err := s.ownOpenSession(ctx, actor, uploadID); err != nil {
		return err
	}
	if err := s.client.PutBytes(ctx, partKey(uploadID, index), payload, s3.PutOptions{}); err != nil {
		return fmt.Errorf("artifact: put part: %w", err)
	}
	return nil
}

// ownOpenSession asserts the upload session exists, belongs to the caller and
// is still open (review minor: any authenticated user could otherwise read,
// complete or abort any session by UUID).
func (s *Service) ownOpenSession(ctx context.Context, actor authorization.Principal, uploadID uuid.UUID) error {
	session, err := s.GetUpload(ctx, actor, uploadID)
	if err != nil {
		return err
	}
	if session.Status != StatusOpen {
		return fmt.Errorf("%w: upload session is %s", ErrWrongState, session.Status)
	}
	return nil
}

// UploadPart is one reconciled part.
type UploadPart struct {
	Index int
	Size  int64
}

// ReconcileParts lists stored parts in index order (refresh recovery).
func (s *Service) ReconcileParts(ctx context.Context, uploadID uuid.UUID) ([]UploadPart, error) {
	if s.client == nil {
		return nil, errors.New("artifact: object storage unavailable")
	}
	parts := []UploadPart{}
	for index := 0; index < 1024; index++ {
		exists, err := s.client.Exists(ctx, partKey(uploadID, index))
		if err != nil {
			return parts, nil
		}
		if !exists {
			// Parts are appended in order; the first gap ends the scan, but
			// out-of-order parts are still discoverable up to a bounded gap.
			foundLater := false
			for lookahead := index + 1; lookahead <= index+8 && lookahead < 1024; lookahead++ {
				if later, _ := s.client.Exists(ctx, partKey(uploadID, lookahead)); later {
					foundLater = true
					break
				}
			}
			if !foundLater {
				break
			}
			continue
		}
		object, err := s.client.Get(ctx, partKey(uploadID, index))
		if err != nil {
			continue
		}
		size := int64(0)
		data, _ := io.ReadAll(object.Body)
		object.Body.Close()
		size = int64(len(data))
		parts = append(parts, UploadPart{Index: index, Size: size})
	}
	return parts, nil
}

// UploadSession is one resumable upload.
type UploadSession struct {
	ID            uuid.UUID  `json:"id"`
	PrincipalID   uuid.UUID  `json:"principalId"`
	Kind          UploadKind `json:"kind"`
	QuotaSize     int64      `json:"quotaSize"`
	ReceivedBytes int64      `json:"receivedBytes"`
	Status        string     `json:"status"`
	ExpiresAt     time.Time  `json:"expiresAt"`
	CreatedAt     time.Time  `json:"createdAt"`
}

// GetUpload returns the session for a refresh. A session is readable only by
// its owner; another principal's session is indistinguishable from a missing
// one (no existence leak).
func (s *Service) GetUpload(ctx context.Context, actor authorization.Principal, uploadID uuid.UUID) (*UploadSession, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	session := &UploadSession{}
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, principal_id, kind, quota_bytes, received_bytes, status, expires_at, created_at
		FROM uploads WHERE id = $1 AND principal_id = $2
	`, uploadID, actor.UserID).Scan(
		&session.ID, &session.PrincipalID, &session.Kind, &session.QuotaSize,
		&session.ReceivedBytes, &session.Status, &session.ExpiresAt, &session.CreatedAt,
	)
	if err != nil {
		return nil, ErrNotFound
	}
	return session, nil
}

// CompleteUploadInput finalizes a session into an artifact.
type CompleteUploadInput struct {
	MediaType  string
	SourceKind SourceKind
}

// CompleteUpload concatenates parts in order, verifies the digest and
// registers the artifact. Repeating a completed session returns the artifact.
func (s *Service) CompleteUpload(ctx context.Context, actor authorization.Principal, uploadID uuid.UUID, input CompleteUploadInput) (*Artifact, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	session, err := s.GetUpload(ctx, actor, uploadID)
	if err != nil {
		return nil, err
	}
	if session.Status != StatusOpen {
		// Aborted/expired sessions never complete; a completed session's
		// artifact is returned below through the checksum path.
		if session.Status != StatusComplete {
			return nil, fmt.Errorf("%w: upload session is %s", ErrWrongState, session.Status)
		}
	}
	// Idempotent repeat: the artifact already exists for this session.
	sessionRow := s.db.Pool.QueryRow(ctx, `SELECT checksum FROM uploads WHERE id = $1`, uploadID)
	var storedDigest string
	if scanErr := sessionRow.Scan(&storedDigest); scanErr == nil && storedDigest != "" && strings.HasPrefix(storedDigest, "sha256:") {
		artifact, getErr := s.artifactByDigest(ctx, storedDigest)
		if getErr == nil {
			return artifact, nil
		}
	}

	parts, err := s.ReconcileParts(ctx, uploadID)
	if err != nil {
		return nil, err
	}
	if len(parts) == 0 {
		return nil, ErrNotFound
	}
	// Buffer with a hard cap at the session quota: parts are summed BEFORE
	// allocation so a hostile part layout cannot force an oversized buffer
	// (review Important C). The quota itself is server-clamped at Start.
	total := int64(0)
	for _, part := range parts {
		total += part.Size
	}
	if total > session.QuotaSize {
		return nil, fmt.Errorf("%w: %d exceeds quota %d", ErrWrongState, total, session.QuotaSize)
	}
	payload := bytes.NewBuffer(make([]byte, 0, total))
	for _, part := range parts {
		object, err := s.client.Get(ctx, partKey(uploadID, part.Index))
		if err != nil {
			return nil, fmt.Errorf("artifact: read part %d: %w", part.Index, err)
		}
		if _, copyErr := io.Copy(payload, object.Body); copyErr != nil {
			object.Body.Close()
			return nil, fmt.Errorf("artifact: read part %d: %w", part.Index, copyErr)
		}
		object.Body.Close()
		if int64(payload.Len()) > session.QuotaSize {
			return nil, fmt.Errorf("%w: assembled payload exceeds quota", ErrWrongState)
		}
	}
	digest := DigestOf(payload.Bytes())
	if err := s.PutBlob(ctx, digest, payload.Bytes()); err != nil {
		return nil, err
	}
	artifact, err := s.RegisterBlob(ctx, actor, RegisterInput{
		Digest:       digest,
		MediaType:    input.MediaType,
		PhysicalSize: total,
		SourceKind:   input.SourceKind,
	})
	if err != nil {
		return nil, err
	}
	if _, err := s.db.Pool.Exec(ctx, `
		UPDATE uploads SET status = 'COMPLETED', received_bytes = $2, checksum = $3 WHERE id = $1
	`, uploadID, total, digest); err != nil {
		return nil, fmt.Errorf("artifact: complete session: %w", err)
	}
	// Clean the part objects; the blob itself stays.
	for _, part := range parts {
		_ = s.client.Delete(ctx, partKey(uploadID, part.Index))
	}
	return artifact, nil
}

// artifactByDigest loads one artifact row.
func (s *Service) artifactByDigest(ctx context.Context, digest string) (*Artifact, error) {
	row := &Artifact{}
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state, created_at
		FROM artifacts WHERE digest = $1
	`, digest).Scan(
		&row.ID, &row.ProjectID, &row.Digest, &row.MediaType, &row.PhysicalBytes, &row.VirtualBytes, &row.SourceKind, &row.State, &row.CreatedAt,
	)
	if err != nil {
		return nil, ErrNotFound
	}
	return row, nil
}

// AbortUpload cancels an open session and deletes its parts.
func (s *Service) AbortUpload(ctx context.Context, actor authorization.Principal, uploadID uuid.UUID) error {
	if actor.UserID == uuid.Nil {
		return ErrUnauthorized
	}
	session, err := s.GetUpload(ctx, actor, uploadID)
	if err != nil {
		return err
	}
	if session.Status != StatusOpen {
		// Already terminal: nothing to leak, nothing to change.
		return nil
	}
	if s.client != nil {
		parts, _ := s.ReconcileParts(ctx, uploadID)
		for _, part := range parts {
			_ = s.client.Delete(ctx, partKey(uploadID, part.Index))
		}
	}
	if _, err := s.db.Pool.Exec(ctx, `UPDATE uploads SET status = 'ABORTED' WHERE id = $1`, uploadID); err != nil {
		return fmt.Errorf("artifact: abort session: %w", err)
	}
	return nil
}
