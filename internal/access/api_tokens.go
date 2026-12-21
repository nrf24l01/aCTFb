package access

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/authtokens"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

const (
	apiTokenAuditActionCreate   = "api_token.create"
	apiTokenAuditActionRevoke   = "api_token.revoke"
	apiTokenAuditResourceType   = "api_token"
	apiTokenSecretSize          = 32
	apiTokenNameMaxLength       = 128
	apiTokenMinGrants           = 1
	apiTokenMaxGrants           = 64
	apiTokenGrantSourceCore     = "core"
	apiTokenCompensationTimeout = 5 * time.Second
)

// CreateApiTokenInput is the admin request to mint an API token for a holder.
// Grants are permission × scope entries validated against the registry and the
// creating actor's live permissions before any row is written.
type CreateApiTokenInput struct {
	HolderUserID uuid.UUID
	Name         string
	Grants       []authtokens.TokenGrant
	ExpiresAt    *time.Time
}

// CreatedApiToken is returned exactly once from CreateApiToken. Secret holds the
// plaintext secret; subsequent reads (ListApiTokens) never carry it.
type CreatedApiToken struct {
	authtokens.Token
	Secret string
}

// ApiTokenService implements admin-facing API-token operations. It is separate
// from the frozen Service/UsersService contracts in service.go.
type ApiTokenService struct {
	db       *postgres.DB
	tokens   *authtokens.TokenStore
	registry authorization.PermissionRegistry
	auth     *authorization.AuthorizerService

	// auditFailure is a test-only seam for deterministically exercising audit
	// failure compensation. It is always nil in production.
	auditFailure func() error
}

// NewApiTokenService constructs the API-token admin service. Dependencies are
// nil-guarded in every method so a partially configured service fails closed
// instead of panicking.
func NewApiTokenService(
	db *postgres.DB,
	tokens *authtokens.TokenStore,
	registry authorization.PermissionRegistry,
	auth *authorization.AuthorizerService,
) *ApiTokenService {
	return &ApiTokenService{
		db:       db,
		tokens:   tokens,
		registry: registry,
		auth:     auth,
	}
}

func (s *ApiTokenService) ready() error {
	if s == nil || s.db == nil || s.db.Pool == nil || s.tokens == nil {
		return ErrNoDatabase
	}
	if s.registry == nil || s.auth == nil {
		return ErrNoAuthorizer
	}
	return nil
}

// RequireManage enforces the live platform.users.manage permission shared by
// the API-token admin operations and the permission-catalog read.
func (s *ApiTokenService) RequireManage(ctx context.Context, actor authorization.Principal) error {
	if err := s.ready(); err != nil {
		return err
	}
	return s.requirePlatformUsersManage(ctx, actor)
}

// requirePlatformUsersManage performs the live global authorization check shared
// by all token operations. It re-reads the actor's state through the authorizer;
// Principal.GlobalRoles is never trusted.
func (s *ApiTokenService) requirePlatformUsersManage(ctx context.Context, actor authorization.Principal) error {
	if s == nil || s.auth == nil {
		return ErrNoAuthorizer
	}
	decision, err := s.auth.Authorize(ctx, actor, authorization.PermissionPlatformUsersManage, authorization.Scope{})
	if err != nil {
		switch {
		case errors.Is(err, authorization.ErrUnauthorized):
			return ErrUnauthorized
		case errors.Is(err, authorization.ErrUserDisabled):
			return ErrUserDisabled
		case errors.Is(err, authorization.ErrForbidden):
			return ErrForbidden
		default:
			return err
		}
	}
	if !decision.Allowed {
		return ErrForbidden
	}
	return nil
}

// CreateApiToken validates the actor, name, grant count, and every grant before
// writing anything. The secret is generated once (32 random bytes, base64url
// without padding) and only SHA-256(secret) is persisted.
func (s *ApiTokenService) CreateApiToken(
	ctx context.Context,
	actor authorization.Principal,
	in CreateApiTokenInput,
) (*CreatedApiToken, error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	if err := s.requirePlatformUsersManage(ctx, actor); err != nil {
		return nil, err
	}

	name := strings.TrimSpace(in.Name)
	if name == "" {
		return nil, ErrApiTokenNameRequired
	}
	if len(name) > apiTokenNameMaxLength {
		return nil, ErrInvalidInput
	}
	if in.ExpiresAt != nil && !in.ExpiresAt.After(time.Now()) {
		return nil, ErrApiTokenExpiresAtInvalid
	}
	if len(in.Grants) < apiTokenMinGrants || len(in.Grants) > apiTokenMaxGrants {
		return nil, ErrApiTokenGrantInvalid
	}

	grants := make([]authtokens.TokenGrant, len(in.Grants))
	for index, grant := range in.Grants {
		permission := authorization.Permission(grant.Permission)
		definition, ok := s.registry.Lookup(permission)
		if !ok || definition.Source != apiTokenGrantSourceCore {
			return nil, ErrApiTokenGrantInvalid
		}
		scope, scopeKind, ok := scopeForTokenGrant(grant)
		if !ok || !authorization.DefinitionAllowsScope(definition, scopeKind) {
			return nil, ErrApiTokenGrantInvalid
		}
		decision, err := s.auth.Authorize(ctx, actor, permission, scope)
		if err != nil {
			switch {
			case errors.Is(err, authorization.ErrUnauthorized):
				return nil, ErrUnauthorized
			case errors.Is(err, authorization.ErrUserDisabled):
				return nil, ErrUserDisabled
			case errors.Is(err, authorization.ErrInvalidScope),
				errors.Is(err, authorization.ErrInvalidPermission),
				errors.Is(err, authorization.ErrBoardNotFound),
				errors.Is(err, authorization.ErrModuleNotFound):
				return nil, ErrApiTokenGrantInvalid
			default:
				return nil, err
			}
		}
		if !decision.Allowed {
			return nil, ErrApiTokenGrantNotAllowed
		}
		grants[index] = grant
	}

	if err := s.holderExists(ctx, in.HolderUserID); err != nil {
		return nil, err
	}

	secretBytes := make([]byte, apiTokenSecretSize)
	if _, err := rand.Read(secretBytes); err != nil {
		return nil, fmt.Errorf("access: generate api token secret: %w", err)
	}
	secret := base64.RawURLEncoding.EncodeToString(secretBytes)
	secretHash := sha256.Sum256([]byte(secret))

	token := authtokens.Token{
		ID:         uuid.New(),
		UserID:     in.HolderUserID,
		Name:       name,
		SecretHash: secretHash[:],
		Grants:     grants,
		CreatedBy:  actor.UserID,
		CreatedAt:  time.Now().UTC(),
		ExpiresAt:  in.ExpiresAt,
	}
	if err := s.tokens.Create(ctx, token); err != nil {
		return nil, err
	}
	// The token store exposes no transaction seam for its single insert, so the
	// audit row is written sequentially after the token row. If the audit fails,
	// the freshly created credential is compensated with a revoke so no live
	// delegated credential exists without its audit row. Details never include
	// the secret or its hash.
	if err := s.writeAudit(ctx, actor.UserID, apiTokenAuditActionCreate, token); err != nil {
		compensateCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), apiTokenCompensationTimeout)
		defer cancel()
		if compensateErr := s.tokens.Revoke(compensateCtx, token.ID); compensateErr != nil {
			return nil, fmt.Errorf("access: api token audit failed: %w; compensating revoke failed: %w", err, compensateErr)
		}
		return nil, fmt.Errorf("access: api token audit failed; compensating revoke succeeded: %w", err)
	}
	// The stored hash covers the inner base64url secret only; the returned
	// string is the ready-to-use bearer actfb_<tokenID>_<secret> that the users
	// authenticator parses and hashes as its secret segment.
	fullSecret := "actfb_" + token.ID.String() + "_" + secret
	return &CreatedApiToken{Token: token, Secret: fullSecret}, nil
}

// ListApiTokens lists every token for holderUserID in any state. The returned
// rows carry SecretHash for internal verification only; no plaintext secret
// exists in the stored model or the result.
func (s *ApiTokenService) ListApiTokens(
	ctx context.Context,
	actor authorization.Principal,
	holderUserID uuid.UUID,
) ([]authtokens.Token, error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	if err := s.requirePlatformUsersManage(ctx, actor); err != nil {
		return nil, err
	}
	if err := s.holderExists(ctx, holderUserID); err != nil {
		return nil, err
	}
	return s.tokens.ListForUser(ctx, holderUserID)
}

// RevokeApiToken marks tokenID revoked and records an audit row. Already
// revoked tokens are treated idempotently: no new mutation or audit row is
// written. Unknown token ids return ErrApiTokenNotFound.
func (s *ApiTokenService) RevokeApiToken(
	ctx context.Context,
	actor authorization.Principal,
	tokenID uuid.UUID,
) error {
	if err := s.ready(); err != nil {
		return err
	}
	if err := s.requirePlatformUsersManage(ctx, actor); err != nil {
		return err
	}
	if tokenID == uuid.Nil {
		return ErrApiTokenNotFound
	}
	token, err := s.loadTokenForRevoke(ctx, tokenID)
	if err != nil {
		return err
	}
	if token.RevokedAt != nil {
		return nil
	}
	if err := s.tokens.Revoke(ctx, tokenID); err != nil {
		return err
	}
	if err := s.writeAudit(ctx, actor.UserID, apiTokenAuditActionRevoke, *token); err != nil {
		return fmt.Errorf("access: api token revoked but audit write failed: %w", err)
	}
	return nil
}

func (s *ApiTokenService) holderExists(ctx context.Context, holderUserID uuid.UUID) error {
	if holderUserID == uuid.Nil {
		return ErrUserNotFound
	}
	var exists bool
	if err := s.db.Pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE id = $1)`, holderUserID).Scan(&exists); err != nil {
		return fmt.Errorf("access: check api token holder: %w", err)
	}
	if !exists {
		return ErrUserNotFound
	}
	return nil
}

func (s *ApiTokenService) loadTokenForRevoke(ctx context.Context, tokenID uuid.UUID) (*authtokens.Token, error) {
	var token authtokens.Token
	var grantsRaw []byte
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, user_id, name, grants, revoked_at
		FROM api_tokens
		WHERE id = $1
	`, tokenID).Scan(&token.ID, &token.UserID, &token.Name, &grantsRaw, &token.RevokedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrApiTokenNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("access: load api token for revoke: %w", err)
	}
	if len(grantsRaw) > 0 {
		if err := json.Unmarshal(grantsRaw, &token.Grants); err != nil {
			return nil, fmt.Errorf("access: decode api token grants: %w", err)
		}
	}
	if token.Grants == nil {
		token.Grants = []authtokens.TokenGrant{}
	}
	return &token, nil
}

func (s *ApiTokenService) writeAudit(ctx context.Context, actorID uuid.UUID, action string, token authtokens.Token) error {
	if s.auditFailure != nil {
		if err := s.auditFailure(); err != nil {
			return fmt.Errorf("access: api token audit failed: %w", err)
		}
	}
	grants := token.Grants
	if grants == nil {
		grants = []authtokens.TokenGrant{}
	}
	details := map[string]any{
		"holder": token.UserID.String(),
		"name":   token.Name,
		"grants": grants,
	}
	payload, err := json.Marshal(details)
	if err != nil {
		return fmt.Errorf("access: encode api token audit details: %w", err)
	}
	if _, err := s.db.Pool.Exec(ctx, `
		INSERT INTO audit_events (actor_user_id, board_id, module_id, action, resource_type, resource_id, details, token_id)
		VALUES ($1, NULL, NULL, $2, $3, $4, $5, $6)
	`, actorID, action, apiTokenAuditResourceType, token.ID, payload, token.ID); err != nil {
		return fmt.Errorf("access: write api token audit event: %w", err)
	}
	return nil
}

// scopeForTokenGrant maps a stored TokenGrant to the Authorize scope and the
// registry scope kind. A module grant without a board is invalid.
func scopeForTokenGrant(grant authtokens.TokenGrant) (authorization.Scope, authorization.PermissionScope, bool) {
	switch {
	case grant.BoardID == nil && grant.ModuleID == nil:
		return authorization.Scope{}, authorization.PermissionScopeGlobal, true
	case grant.BoardID == nil:
		return authorization.Scope{}, "", false
	case grant.ModuleID == nil:
		return authorization.Scope{BoardID: *grant.BoardID}, authorization.PermissionScopeBoard, true
	default:
		return authorization.Scope{BoardID: *grant.BoardID, ModuleID: grant.ModuleID}, authorization.PermissionScopeModule, true
	}
}
