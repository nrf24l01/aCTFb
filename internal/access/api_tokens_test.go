package access

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/authtokens"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

type apiTokenTestEnv struct {
	db       *postgres.DB
	fixture  accessFixture
	registry *authorization.Registry
	authz    *authorization.AuthorizerService
	tokens   *authtokens.TokenStore
	svc      *ApiTokenService
}

func newApiTokenTestEnv(t *testing.T) apiTokenTestEnv {
	t.Helper()
	db := newTestDB(t)
	f := seedAccessFixture(t, db)
	registry := authorization.NewRegistry()
	authz := authorization.NewAuthorizer(db,
		authorization.WithPermissionRegistry(registry),
		authorization.WithGrantChecker(authorization.NewGrantStore(db, authorization.WithGrantRegistry(registry))),
	)
	tokens := authtokens.NewTokenStore(db)
	svc := NewApiTokenService(db, tokens, registry, authz)
	return apiTokenTestEnv{
		db:       db,
		fixture:  f,
		registry: registry,
		authz:    authz,
		tokens:   tokens,
		svc:      svc,
	}
}

func apiTokenInnerSecret(t *testing.T, bearer string, wantID uuid.UUID) string {
	t.Helper()
	if !strings.HasPrefix(bearer, "actfb_") {
		t.Fatalf("bearer token %q missing actfb_ prefix", bearer)
	}
	parts := strings.SplitN(strings.TrimPrefix(bearer, "actfb_"), "_", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		t.Fatalf("bearer token %q is not actfb_<uuid>_<secret>", bearer)
	}
	if parts[0] != wantID.String() {
		t.Fatalf("bearer token uuid segment = %q, want token id %s", parts[0], wantID)
	}
	return parts[1]
}

// (a) create returns the full actfb_ bearer secret once and persists only
// SHA-256(inner secret), matching the users authenticator's parsing.
func TestApiTokenCreateReturnsSecretOnceAndPersistsHash(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate
	expiresAt := time.Now().UTC().Add(24 * time.Hour).Truncate(time.Microsecond)

	created, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "  agent  ",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
		ExpiresAt:    &expiresAt,
	})
	if err != nil {
		t.Fatalf("create api token: %v", err)
	}
	if created == nil {
		t.Fatal("create api token returned nil")
	}
	if created.ID == uuid.Nil {
		t.Fatal("created token id is nil")
	}
	if created.Name != "agent" {
		t.Fatalf("created token name = %q, want trimmed %q", created.Name, "agent")
	}
	if created.UserID != env.fixture.User1 || created.CreatedBy != env.fixture.Admin {
		t.Fatalf("created holder=%s createdBy=%s, want holder=%s createdBy=%s",
			created.UserID, created.CreatedBy, env.fixture.User1, env.fixture.Admin)
	}
	if created.ExpiresAt == nil || !created.ExpiresAt.Equal(expiresAt) {
		t.Fatalf("created expiresAt = %v, want %s", created.ExpiresAt, expiresAt)
	}
	if created.Secret == "" {
		t.Fatal("created secret is empty")
	}
	innerSecret := apiTokenInnerSecret(t, created.Secret, created.ID)
	if len(innerSecret) != 43 {
		t.Fatalf("inner secret length = %d, want 43 (base64url of 32 bytes)", len(innerSecret))
	}
	rawSecret, err := base64.RawURLEncoding.DecodeString(innerSecret)
	if err != nil {
		t.Fatalf("inner secret is not base64url: %v", err)
	}
	if len(rawSecret) != 32 {
		t.Fatalf("decoded inner secret length = %d, want 32", len(rawSecret))
	}

	var storedHash []byte
	if err := env.db.Pool.QueryRow(ctx, `SELECT secret_hash FROM api_tokens WHERE id = $1`, created.ID).Scan(&storedHash); err != nil {
		t.Fatalf("load persisted secret hash: %v", err)
	}
	if bytes.Equal(storedHash, []byte(created.Secret)) || bytes.Equal(storedHash, []byte(innerSecret)) {
		t.Fatal("persisted secret_hash equals a plaintext secret")
	}
	wantHash := sha256.Sum256([]byte(innerSecret))
	fullBearerHash := sha256.Sum256([]byte(created.Secret))
	if bytes.Equal(storedHash, fullBearerHash[:]) {
		t.Fatal("persisted secret_hash hashes the full bearer token, want SHA-256(inner secret) only")
	}
	if !bytes.Equal(storedHash, wantHash[:]) {
		t.Fatalf("persisted secret_hash = %x, want SHA-256(inner secret) = %x", storedHash, wantHash[:])
	}
	if !bytes.Equal(created.SecretHash, wantHash[:]) {
		t.Fatalf("returned SecretHash = %x, want %x", created.SecretHash, wantHash[:])
	}

	found, err := env.tokens.FindLiveByTokenID(ctx, created.ID)
	if err != nil {
		t.Fatalf("find live token after create: %v", err)
	}
	if !bytes.Equal(found.SecretHash, wantHash[:]) {
		t.Fatalf("store secret hash = %x, want %x", found.SecretHash, wantHash[:])
	}
	if len(found.Grants) != 1 || found.Grants[0].Permission != string(authorization.PermissionBoardRead) || found.Grants[0].BoardID == nil || *found.Grants[0].BoardID != boardID {
		t.Fatalf("persisted grants = %+v", found.Grants)
	}

	second, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "agent-two",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardCreate)}},
	})
	if err != nil {
		t.Fatalf("create second api token: %v", err)
	}
	secondInner := apiTokenInnerSecret(t, second.Secret, second.ID)
	if secondInner == innerSecret {
		t.Fatal("two created tokens share the same inner secret")
	}
}

// (b) non-core (plugin) and unknown permissions are rejected before any write.
func TestApiTokenCreateRejectsNonCoreAndUnknownGrants(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	pluginPermission := authorization.Permission("plugin.example.hello.view")
	if err := authorization.RegisterPluginPermissions(env.registry, "example.hello", []authorization.PermissionDefinition{{
		Permission: pluginPermission,
		Scopes:     []authorization.PermissionScope{authorization.PermissionScopeBoard},
	}}); err != nil {
		t.Fatalf("register plugin permission: %v", err)
	}
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate

	for name, grant := range map[string]authtokens.TokenGrant{
		"plugin permission":  {Permission: string(pluginPermission), BoardID: &boardID},
		"unknown permission": {Permission: "not.a.permission"},
	} {
		_, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
			HolderUserID: env.fixture.User1,
			Name:         "bad-" + strings.ReplaceAll(name, " ", "-"),
			Grants:       []authtokens.TokenGrant{grant},
		})
		if !errors.Is(err, ErrApiTokenGrantInvalid) {
			t.Fatalf("%s grant create = %v, want ErrApiTokenGrantInvalid", name, err)
		}
	}

	var count int
	if err := env.db.Pool.QueryRow(ctx, `SELECT count(*)::int FROM api_tokens`).Scan(&count); err != nil {
		t.Fatalf("count tokens: %v", err)
	}
	if count != 0 {
		t.Fatalf("rejected grants inserted %d token rows, want 0", count)
	}
}

// (c) a grant outside the creating actor's live decision is rejected, while a
// grant the actor holds is accepted.
func TestApiTokenCreateRejectsGrantOutsideActorDecision(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	// Make User1 a non-admin actor who can manage users through an explicit
	// global permission grant, but who does not otherwise hold board.update on
	// the public board or global board.create.
	grantStore := authorization.NewGrantStore(env.db, authorization.WithGrantRegistry(env.registry))
	if _, err := grantStore.Grant(ctx, authorization.GrantParams{
		UserID:     env.fixture.User1,
		Permission: authorization.PermissionPlatformUsersManage,
		Scope:      authorization.Scope{},
		GrantedBy:  env.fixture.Admin,
	}); err != nil {
		t.Fatalf("grant platform.users.manage to non-admin actor: %v", err)
	}
	actor := authorization.Principal{UserID: env.fixture.User1}
	boardPublic := env.fixture.BoardPublic
	boardPrivate := env.fixture.BoardPrivate

	cases := []struct {
		name  string
		grant authtokens.TokenGrant
	}{
		{
			name:  "board-scoped grant actor lacks",
			grant: authtokens.TokenGrant{Permission: string(authorization.PermissionBoardUpdate), BoardID: &boardPublic},
		},
		{
			name:  "global grant actor lacks",
			grant: authtokens.TokenGrant{Permission: string(authorization.PermissionBoardCreate)},
		},
	}
	for _, tc := range cases {
		_, err := env.svc.CreateApiToken(ctx, actor, CreateApiTokenInput{
			HolderUserID: env.fixture.User2,
			Name:         "not-allowed",
			Grants:       []authtokens.TokenGrant{tc.grant},
		})
		if !errors.Is(err, ErrApiTokenGrantNotAllowed) {
			t.Fatalf("%s create = %v, want ErrApiTokenGrantNotAllowed", tc.name, err)
		}
	}

	// Positive twin: User1 is board_owner on BoardPrivate, so the same actor
	// may delegate board.read scoped to BoardPrivate.
	created, err := env.svc.CreateApiToken(ctx, actor, CreateApiTokenInput{
		HolderUserID: env.fixture.User2,
		Name:         "allowed-grant",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardPrivate}},
	})
	if err != nil {
		t.Fatalf("create token with allowed grant: %v", err)
	}
	if created == nil || created.Secret == "" {
		t.Fatalf("created token = %+v", created)
	}
}

// (d) list returns stored tokens with no plaintext secret field.
func TestApiTokenListDoesNotExposeSecret(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate

	created, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "list-agent",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
	})
	if err != nil {
		t.Fatalf("create token for list: %v", err)
	}
	listed, err := env.svc.ListApiTokens(ctx, admin, env.fixture.User1)
	if err != nil {
		t.Fatalf("list tokens: %v", err)
	}
	if len(listed) != 1 {
		t.Fatalf("listed tokens = %d, want 1", len(listed))
	}
	if listed[0].ID != created.ID || listed[0].Name != "list-agent" || listed[0].UserID != env.fixture.User1 {
		t.Fatalf("listed token = %+v, want id=%s name=list-agent holder=%s", listed[0], created.ID, env.fixture.User1)
	}
	if _, ok := reflect.TypeOf(authtokens.Token{}).FieldByName("Secret"); ok {
		t.Fatal("authtokens.Token must not carry a Secret field")
	}
	if _, ok := reflect.TypeOf(listed[0]).FieldByName("Secret"); ok {
		t.Fatal("listed token type must not carry a Secret field")
	}
	if strings.Contains(fmt.Sprintf("%+v", listed), created.Secret) {
		t.Fatal("listed tokens contain the plaintext secret")
	}
	if bytes.Equal(listed[0].SecretHash, []byte(created.Secret)) {
		t.Fatal("listed token SecretHash equals the plaintext secret")
	}
}

// (e) revoke marks the token revoked so it is no longer live.
func TestApiTokenRevokeMarksRevoked(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate

	created, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "revocable-agent",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
	})
	if err != nil {
		t.Fatalf("create token for revoke: %v", err)
	}
	if _, err := env.tokens.FindLiveByTokenID(ctx, created.ID); err != nil {
		t.Fatalf("token not live before revoke: %v", err)
	}
	if err := env.svc.RevokeApiToken(ctx, admin, created.ID); err != nil {
		t.Fatalf("revoke token: %v", err)
	}
	if _, err := env.tokens.FindLiveByTokenID(ctx, created.ID); !errors.Is(err, authtokens.ErrTokenNotFound) {
		t.Fatalf("find revoked token = %v, want authtokens.ErrTokenNotFound", err)
	}
	listed, err := env.svc.ListApiTokens(ctx, admin, env.fixture.User1)
	if err != nil {
		t.Fatalf("list after revoke: %v", err)
	}
	if len(listed) != 1 || listed[0].RevokedAt == nil {
		t.Fatalf("revoked token = %+v, want RevokedAt set", listed)
	}
	if err := env.svc.RevokeApiToken(ctx, admin, uuid.New()); !errors.Is(err, ErrApiTokenNotFound) {
		t.Fatalf("revoke unknown token = %v, want ErrApiTokenNotFound", err)
	}
}

// (f) create and revoke each write one audit row, with token_id set and no
// secret material in details.
func TestApiTokenAuditRowsExistAndNeverContainSecret(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate

	created, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "audited-agent",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
	})
	if err != nil {
		t.Fatalf("create token for audit: %v", err)
	}
	if err := env.svc.RevokeApiToken(ctx, admin, created.ID); err != nil {
		t.Fatalf("revoke token for audit: %v", err)
	}

	rows, err := env.db.Pool.Query(ctx, `
		SELECT action, actor_user_id, resource_type, resource_id, token_id, details::text
		FROM audit_events
		WHERE action IN ('api_token.create', 'api_token.revoke')
		ORDER BY action
	`)
	if err != nil {
		t.Fatalf("query api token audit rows: %v", err)
	}
	defer rows.Close()

	seen := map[string]bool{}
	secretHashHex := hex.EncodeToString(created.SecretHash)
	innerSecret := apiTokenInnerSecret(t, created.Secret, created.ID)
	for rows.Next() {
		var action, resourceType, detailsText string
		var actorUserID uuid.UUID
		var resourceID, tokenID pgtype.UUID
		if err := rows.Scan(&action, &actorUserID, &resourceType, &resourceID, &tokenID, &detailsText); err != nil {
			t.Fatalf("scan audit row: %v", err)
		}
		seen[action] = true
		if actorUserID != env.fixture.Admin {
			t.Fatalf("%s audit actor = %s, want %s", action, actorUserID, env.fixture.Admin)
		}
		if resourceType != "api_token" {
			t.Fatalf("%s audit resource_type = %q, want api_token", action, resourceType)
		}
		if !resourceID.Valid || uuid.UUID(resourceID.Bytes) != created.ID {
			t.Fatalf("%s audit resource_id = %v, want %s", action, resourceID, created.ID)
		}
		if !tokenID.Valid || uuid.UUID(tokenID.Bytes) != created.ID {
			t.Fatalf("%s audit token_id = %v, want %s", action, tokenID, created.ID)
		}
		if strings.Contains(detailsText, created.Secret) || strings.Contains(detailsText, innerSecret) {
			t.Fatalf("%s audit details contain the plaintext secret: %s", action, detailsText)
		}
		if strings.Contains(strings.ToLower(detailsText), strings.ToLower(secretHashHex)) {
			t.Fatalf("%s audit details contain the secret hash: %s", action, detailsText)
		}
		var details map[string]any
		if err := json.Unmarshal([]byte(detailsText), &details); err != nil {
			t.Fatalf("decode %s audit details: %v", action, err)
		}
		if details["holder"] != env.fixture.User1.String() {
			t.Fatalf("%s audit details holder = %v, want %s", action, details["holder"], env.fixture.User1)
		}
		if details["name"] != "audited-agent" {
			t.Fatalf("%s audit details name = %v, want audited-agent", action, details["name"])
		}
		if _, ok := details["grants"]; !ok {
			t.Fatalf("%s audit details missing grants: %s", action, detailsText)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate audit rows: %v", err)
	}
	for _, action := range []string{"api_token.create", "api_token.revoke"} {
		if !seen[action] {
			t.Fatalf("missing audit row for %s", action)
		}
	}
}

// (g) every operation requires a live platform.users.manage decision.
func TestApiTokenOperationsRequirePlatformUsersManage(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	boardID := env.fixture.BoardPrivate
	validInput := CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "nope",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
	}

	for name, actor := range map[string]authorization.Principal{
		"non-admin":    {UserID: env.fixture.User1},
		"forged admin": {UserID: env.fixture.User1, GlobalRoles: []string{"admin"}},
	} {
		if _, err := env.svc.CreateApiToken(ctx, actor, validInput); !errors.Is(err, ErrForbidden) {
			t.Fatalf("%s create = %v, want ErrForbidden", name, err)
		}
		if _, err := env.svc.ListApiTokens(ctx, actor, env.fixture.User1); !errors.Is(err, ErrForbidden) {
			t.Fatalf("%s list = %v, want ErrForbidden", name, err)
		}
		if err := env.svc.RevokeApiToken(ctx, actor, uuid.New()); !errors.Is(err, ErrForbidden) {
			t.Fatalf("%s revoke = %v, want ErrForbidden", name, err)
		}
	}

	unknown := authorization.Principal{UserID: uuid.New()}
	if _, err := env.svc.CreateApiToken(ctx, unknown, validInput); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("unknown actor create = %v, want ErrUnauthorized", err)
	}

	disabled := authorization.Principal{UserID: env.fixture.Disabled}
	if _, err := env.svc.CreateApiToken(ctx, disabled, validInput); !errors.Is(err, ErrUserDisabled) {
		t.Fatalf("disabled create = %v, want ErrUserDisabled", err)
	}
	if _, err := env.svc.ListApiTokens(ctx, disabled, env.fixture.User1); !errors.Is(err, ErrUserDisabled) {
		t.Fatalf("disabled list = %v, want ErrUserDisabled", err)
	}
	if err := env.svc.RevokeApiToken(ctx, disabled, uuid.New()); !errors.Is(err, ErrUserDisabled) {
		t.Fatalf("disabled revoke = %v, want ErrUserDisabled", err)
	}
}

func TestApiTokenCreateValidationBeforeWrite(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate
	moduleID := env.fixture.ModulePrivate
	validBoardRead := authtokens.TokenGrant{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}

	many := make([]authtokens.TokenGrant, 65)
	for i := range many {
		many[i] = validBoardRead
	}

	cases := []struct {
		name    string
		input   CreateApiTokenInput
		wantErr error
	}{
		{
			name: "empty name",
			input: CreateApiTokenInput{
				HolderUserID: env.fixture.User1,
				Name:         "   ",
				Grants:       []authtokens.TokenGrant{validBoardRead},
			},
			wantErr: ErrApiTokenNameRequired,
		},
		{
			name: "overlong name",
			input: CreateApiTokenInput{
				HolderUserID: env.fixture.User1,
				Name:         strings.Repeat("a", 129),
				Grants:       []authtokens.TokenGrant{validBoardRead},
			},
			wantErr: ErrInvalidInput,
		},
		{
			name: "no grants",
			input: CreateApiTokenInput{
				HolderUserID: env.fixture.User1,
				Name:         "no-grants",
			},
			wantErr: ErrApiTokenGrantInvalid,
		},
		{
			name: "too many grants",
			input: CreateApiTokenInput{
				HolderUserID: env.fixture.User1,
				Name:         "too-many-grants",
				Grants:       many,
			},
			wantErr: ErrApiTokenGrantInvalid,
		},
		{
			name: "module grant without board",
			input: CreateApiTokenInput{
				HolderUserID: env.fixture.User1,
				Name:         "module-without-board",
				Grants: []authtokens.TokenGrant{{
					Permission: string(authorization.PermissionModuleTasksManage),
					ModuleID:   &moduleID,
				}},
			},
			wantErr: ErrApiTokenGrantInvalid,
		},
		{
			name: "past expiry",
			input: CreateApiTokenInput{
				HolderUserID: env.fixture.User1,
				Name:         "past-expiry",
				Grants:       []authtokens.TokenGrant{validBoardRead},
				ExpiresAt:    timePtr(time.Now().UTC().Add(-time.Minute)),
			},
			wantErr: ErrApiTokenExpiresAtInvalid,
		},
		{
			name: "global permission with board scope",
			input: CreateApiTokenInput{
				HolderUserID: env.fixture.User1,
				Name:         "global-permission-board-scope",
				Grants: []authtokens.TokenGrant{{
					Permission: string(authorization.PermissionBoardCreate),
					BoardID:    &boardID,
				}},
			},
			wantErr: ErrApiTokenGrantInvalid,
		},
	}
	for _, tc := range cases {
		_, err := env.svc.CreateApiToken(ctx, admin, tc.input)
		if !errors.Is(err, tc.wantErr) {
			t.Fatalf("%s create = %v, want %v", tc.name, err, tc.wantErr)
		}
	}

	var count int
	if err := env.db.Pool.QueryRow(ctx, `SELECT count(*)::int FROM api_tokens`).Scan(&count); err != nil {
		t.Fatalf("count tokens: %v", err)
	}
	if count != 0 {
		t.Fatalf("validation failures inserted %d token rows, want 0", count)
	}
}

func TestApiTokenServiceNilDependenciesReturnErrors(t *testing.T) {
	ctx := context.Background()
	var nilSvc *ApiTokenService
	if _, err := nilSvc.CreateApiToken(ctx, authorization.Principal{}, CreateApiTokenInput{}); !errors.Is(err, ErrNoDatabase) {
		t.Fatalf("nil receiver create = %v, want ErrNoDatabase", err)
	}
	svc := NewApiTokenService(nil, nil, nil, nil)
	if _, err := svc.ListApiTokens(ctx, authorization.Principal{}, uuid.New()); !errors.Is(err, ErrNoDatabase) {
		t.Fatalf("nil dependencies list = %v, want ErrNoDatabase", err)
	}
	if err := svc.RevokeApiToken(ctx, authorization.Principal{}, uuid.New()); !errors.Is(err, ErrNoDatabase) {
		t.Fatalf("nil dependencies revoke = %v, want ErrNoDatabase", err)
	}
}

func TestApiTokenCreateCompensatesAuditFailure(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate
	injected := errors.New("injected audit failure")
	env.svc.auditFailure = func() error { return injected }

	created, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "compensated-agent",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
	})
	if err == nil {
		t.Fatal("create with audit failure succeeded, want error")
	}
	if created != nil {
		t.Fatalf("create with audit failure returned token %+v, want nil", created)
	}
	if !errors.Is(err, injected) {
		t.Fatalf("create error = %v, want wrapped injected audit failure", err)
	}

	var tokenID uuid.UUID
	var revoked bool
	if err := env.db.Pool.QueryRow(ctx, `
		SELECT id, revoked_at IS NOT NULL FROM api_tokens WHERE name = $1
	`, "compensated-agent").Scan(&tokenID, &revoked); err != nil {
		t.Fatalf("load compensated token row: %v", err)
	}
	if !revoked {
		t.Fatal("token row persisted without audit was not compensated via revoke")
	}
	if _, err := env.tokens.FindLiveByTokenID(ctx, tokenID); !errors.Is(err, authtokens.ErrTokenNotFound) {
		t.Fatalf("find compensated token = %v, want authtokens.ErrTokenNotFound", err)
	}
	var auditCount int
	if err := env.db.Pool.QueryRow(ctx, `SELECT count(*)::int FROM audit_events WHERE action = 'api_token.create'`).Scan(&auditCount); err != nil {
		t.Fatalf("count create audit rows: %v", err)
	}
	if auditCount != 0 {
		t.Fatalf("failed-audit create wrote %d audit rows, want 0", auditCount)
	}
}

func timePtr(value time.Time) *time.Time { return &value }

func TestApiTokenCreateCompensatesAuditFailureEvenWithCancelledRequestContext(t *testing.T) {
	env := newApiTokenTestEnv(t)
	baseCtx := context.Background()
	ctx, cancel := context.WithCancel(baseCtx)
	defer cancel()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate
	injected := errors.New("injected audit failure")
	svc := NewApiTokenService(env.db, env.tokens, env.registry, env.authz)
	svc.auditFailure = func() error {
		cancel()
		return injected
	}

	created, err := svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "compensation-cancelled-agent",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
	})
	if err == nil {
		t.Fatal("create with audit failure and cancelled request context succeeded, want error")
	}
	if created != nil {
		t.Fatalf("create with audit failure returned token %+v, want nil", created)
	}
	if !errors.Is(err, injected) {
		t.Fatalf("create error = %v, want wrapped injected audit failure", err)
	}
	if !strings.Contains(err.Error(), "compensating revoke succeeded") {
		t.Fatalf("create error = %q, want compensating revoke to succeed despite cancelled request context", err.Error())
	}

	var tokenID uuid.UUID
	var revoked bool
	if err := env.db.Pool.QueryRow(baseCtx, `
		SELECT id, revoked_at IS NOT NULL FROM api_tokens WHERE name = $1
	`, "compensation-cancelled-agent").Scan(&tokenID, &revoked); err != nil {
		t.Fatalf("load compensated token row: %v", err)
	}
	if !revoked {
		t.Fatal("token row persisted without audit was not compensated via revoke")
	}
	if _, err := env.tokens.FindLiveByTokenID(baseCtx, tokenID); !errors.Is(err, authtokens.ErrTokenNotFound) {
		t.Fatalf("find compensated token = %v, want authtokens.ErrTokenNotFound", err)
	}
}

func TestApiTokenRevokeSurfacesAuditFailure(t *testing.T) {
	env := newApiTokenTestEnv(t)
	ctx := context.Background()
	admin := authorization.Principal{UserID: env.fixture.Admin}
	boardID := env.fixture.BoardPrivate
	created, err := env.svc.CreateApiToken(ctx, admin, CreateApiTokenInput{
		HolderUserID: env.fixture.User1,
		Name:         "revoke-audit-failure-agent",
		Grants:       []authtokens.TokenGrant{{Permission: string(authorization.PermissionBoardRead), BoardID: &boardID}},
	})
	if err != nil {
		t.Fatalf("create token for revoke audit failure: %v", err)
	}
	injected := errors.New("injected audit failure")
	env.svc.auditFailure = func() error { return injected }

	err = env.svc.RevokeApiToken(ctx, admin, created.ID)
	if err == nil {
		t.Fatal("revoke with audit failure succeeded, want error")
	}
	if !errors.Is(err, injected) {
		t.Fatalf("revoke error = %v, want wrapped injected audit failure", err)
	}
	if !strings.Contains(err.Error(), "revoked") {
		t.Fatalf("revoke error = %q, want it to state the token was revoked", err.Error())
	}
	if _, err := env.tokens.FindLiveByTokenID(ctx, created.ID); !errors.Is(err, authtokens.ErrTokenNotFound) {
		t.Fatalf("find token after failed-audit revoke = %v, want authtokens.ErrTokenNotFound", err)
	}
	var revokeAudits int
	if err := env.db.Pool.QueryRow(ctx, `SELECT count(*)::int FROM audit_events WHERE action = 'api_token.revoke'`).Scan(&revokeAudits); err != nil {
		t.Fatalf("count revoke audit rows: %v", err)
	}
	if revokeAudits != 0 {
		t.Fatalf("failed-audit revoke wrote %d audit rows, want 0", revokeAudits)
	}
}
