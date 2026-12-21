package authtokens

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// TokenStore implements API token persistence. The store never logs secrets
// or secret hashes.
type TokenStore struct {
	db *postgres.DB
}

// NewTokenStore constructs a token store backed by db.
func NewTokenStore(db *postgres.DB) *TokenStore {
	return &TokenStore{db: db}
}

// Create persists one token row. The caller must supply a non-nil ID; a zero
// CreatedAt is filled with the database clock and nil Grants is stored as an
// empty JSON array. A live token with the same (user_id, name) is rejected
// with ErrTokenNameExists; an expired predecessor is retired so its name can
// be reused (migration 040).
func (s *TokenStore) Create(ctx context.Context, t Token) error {
	if t.ID == uuid.Nil {
		return ErrTokenIDRequired
	}
	if s == nil || s.db == nil || s.db.Pool == nil {
		return ErrNoDatabase
	}
	grants := t.Grants
	if grants == nil {
		grants = []TokenGrant{}
	}
	payload, err := json.Marshal(grants)
	if err != nil {
		return fmt.Errorf("authtokens: encode token grants: %w", err)
	}
	var createdAt any
	if !t.CreatedAt.IsZero() {
		createdAt = t.CreatedAt
	}
	_, err = s.db.Pool.Exec(ctx, `
		INSERT INTO api_tokens (
			id, user_id, name, secret_hash, grants, created_by,
			created_at, expires_at, last_used_at, revoked_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::timestamptz, NOW()), $8, $9, $10)
	`, t.ID, t.UserID, t.Name, t.SecretHash, payload, t.CreatedBy, createdAt, t.ExpiresAt, t.LastUsedAt, t.RevokedAt)
	if err != nil {
		if isUniqueViolation(err) {
			return fmt.Errorf("%w: %v", ErrTokenNameExists, err)
		}
		return fmt.Errorf("authtokens: insert token: %w", err)
	}
	return nil
}

// ListForUser returns every token for userID in any state (live, expired,
// revoked), newest first.
func (s *TokenStore) ListForUser(ctx context.Context, userID uuid.UUID) ([]Token, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	rows, err := s.db.Pool.Query(ctx, `
		SELECT id, user_id, name, secret_hash, grants, created_by,
		       created_at, expires_at, last_used_at, revoked_at
		FROM api_tokens
		WHERE user_id = $1
		ORDER BY created_at DESC, id
	`, userID)
	if err != nil {
		return nil, fmt.Errorf("authtokens: list tokens: %w", err)
	}
	defer rows.Close()

	tokens := make([]Token, 0)
	for rows.Next() {
		token, err := scanToken(rows)
		if err != nil {
			return nil, err
		}
		tokens = append(tokens, token)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("authtokens: iterate tokens: %w", err)
	}
	return tokens, nil
}

// Revoke marks tokenID revoked. It is idempotent: only the first call sets
// revoked_at, and later calls leave it unchanged.
func (s *TokenStore) Revoke(ctx context.Context, tokenID uuid.UUID) error {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return ErrNoDatabase
	}
	if _, err := s.db.Pool.Exec(ctx, `
		UPDATE api_tokens SET revoked_at = NOW()
		WHERE id = $1 AND revoked_at IS NULL
	`, tokenID); err != nil {
		return fmt.Errorf("authtokens: revoke token: %w", err)
	}
	return nil
}

// FindLiveByTokenID returns the token only when it is neither revoked nor
// expired; otherwise it returns ErrTokenNotFound.
func (s *TokenStore) FindLiveByTokenID(ctx context.Context, tokenID uuid.UUID) (*Token, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	row := s.db.Pool.QueryRow(ctx, `
		SELECT id, user_id, name, secret_hash, grants, created_by,
		       created_at, expires_at, last_used_at, revoked_at
		FROM api_tokens
		WHERE id = $1
		  AND revoked_at IS NULL
		  AND (expires_at IS NULL OR expires_at > clock_timestamp())
	`, tokenID)
	token, err := scanToken(row)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrTokenNotFound
		}
		return nil, err
	}
	return &token, nil
}

// HasTokenGrant mirrors the permission_grants matcher in internal/authorization/grants.go
// (hasGrantWith): a global grant matches only a global request; a board grant matches
// that board and any module request within it; a module grant matches only that module.
// The token itself must be live (not revoked, not expired) or this returns false.
func (s *TokenStore) HasTokenGrant(ctx context.Context, tokenID uuid.UUID, permission string, boardID, moduleID *uuid.UUID) (bool, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return false, ErrNoDatabase
	}
	if tokenID == uuid.Nil || permission == "" {
		return false, nil
	}
	var exists bool
	err := s.db.Pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM api_tokens t
			CROSS JOIN LATERAL jsonb_array_elements(t.grants) AS g
			WHERE t.id = $1
			  AND t.revoked_at IS NULL
			  AND (t.expires_at IS NULL OR t.expires_at > clock_timestamp())
			  AND g->>'permission' = $2
			  AND (
				($3::uuid IS NULL AND g->>'boardUuid' IS NULL AND g->>'moduleUuid' IS NULL)
				OR ($3::uuid IS NOT NULL AND g->>'boardUuid' IS NOT NULL AND (g->>'boardUuid')::uuid = $3 AND (
					($4::uuid IS NULL AND g->>'moduleUuid' IS NULL)
					OR ($4::uuid IS NOT NULL AND (g->>'moduleUuid' IS NULL OR ((g->>'moduleUuid') IS NOT NULL AND (g->>'moduleUuid')::uuid = $4)))
				))
			  )
		)
	`, tokenID, permission, nullableUUID(boardID), nullableUUID(moduleID)).Scan(&exists)
	if err != nil {
		return false, fmt.Errorf("authtokens: check token grant: %w", err)
	}
	return exists, nil
}

// TouchLastUsed records the token's last use with the database clock. It is
// unconditional; throttling lives in the caller.
func (s *TokenStore) TouchLastUsed(ctx context.Context, tokenID uuid.UUID) error {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return ErrNoDatabase
	}
	if _, err := s.db.Pool.Exec(ctx, `
		UPDATE api_tokens SET last_used_at = NOW()
		WHERE id = $1
	`, tokenID); err != nil {
		return fmt.Errorf("authtokens: touch token last used: %w", err)
	}
	return nil
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanToken(row rowScanner) (Token, error) {
	var token Token
	var grantsRaw []byte
	if err := row.Scan(
		&token.ID, &token.UserID, &token.Name, &token.SecretHash, &grantsRaw,
		&token.CreatedBy, &token.CreatedAt, &token.ExpiresAt, &token.LastUsedAt, &token.RevokedAt,
	); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Token{}, err
		}
		return Token{}, fmt.Errorf("authtokens: scan token: %w", err)
	}
	if len(grantsRaw) > 0 {
		if err := json.Unmarshal(grantsRaw, &token.Grants); err != nil {
			return Token{}, fmt.Errorf("authtokens: decode token grants: %w", err)
		}
	}
	if token.Grants == nil {
		token.Grants = []TokenGrant{}
	}
	return token, nil
}

func nullableUUID(value *uuid.UUID) any {
	if value == nil {
		return nil
	}
	return *value
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
