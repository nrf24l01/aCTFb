// Package authtokens stores admin-created API tokens used as bearer
// credentials by non-interactive clients such as AI agents.
package authtokens

import (
	"errors"
	"time"

	"github.com/google/uuid"
)

// TokenGrant is one permission entry attached to an API token. BoardID and
// ModuleID scope the grant; nil BoardID means global and nil ModuleID with a
// board means board scope.
type TokenGrant struct {
	Permission string     `json:"permission"`
	BoardID    *uuid.UUID `json:"boardUuid,omitempty"`
	ModuleID   *uuid.UUID `json:"moduleUuid,omitempty"`
}

// Token is one stored API token row. SecretHash holds SHA-256(secret); the
// plaintext secret is never persisted.
type Token struct {
	ID         uuid.UUID
	UserID     uuid.UUID
	Name       string
	SecretHash []byte
	Grants     []TokenGrant
	CreatedBy  uuid.UUID
	CreatedAt  time.Time
	ExpiresAt  *time.Time
	LastUsedAt *time.Time
	RevokedAt  *time.Time
}

var (
	// ErrTokenNotFound reports that no live token exists for the requested id.
	ErrTokenNotFound = errors.New("authtokens: token not found")
	// ErrTokenIDRequired reports that Create was called without a token id.
	ErrTokenIDRequired = errors.New("authtokens: token id is required")
	// ErrNoDatabase reports that the token store has no database configured.
	ErrNoDatabase = errors.New("authtokens: database is not configured")
	// ErrTokenNameExists reports that the user already has a live token with
	// the requested name.
	ErrTokenNameExists = errors.New("authtokens: active token with this name already exists")
)
