package http

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/labstack/echo/v5"
	"github.com/pressly/goose/v3"

	"github.com/nrf24l01/actfb/internal/access"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/authtokens"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/users"
)

type apiTokenHTTPAuthenticator map[string]*users.User

func (a apiTokenHTTPAuthenticator) AuthenticateAccessToken(_ context.Context, token string) (*users.User, users.AuthContext, error) {
	user, ok := a[token]
	if !ok || user == nil {
		return nil, users.AuthContext{}, errors.New("invalid token")
	}
	return user, users.AuthContext{}, nil
}

type apiTokenHTTPFixture struct {
	db         *postgres.DB
	router     *echo.Echo
	admin      *users.User
	member     *users.User
	registry   *authorization.Registry
	grantStore *authorization.GrantStore
}

func newApiTokenHTTPFixture(t *testing.T) apiTokenHTTPFixture {
	t.Helper()
	db := newApiTokenHTTPDB(t)

	admin := insertAPIHTTPUser(t, db, "http-admin", true)
	member := insertAPIHTTPUser(t, db, "http-member", false)

	registry := authorization.NewRegistry()
	if err := authorization.RegisterPluginPermissions(registry, "example.hello", []authorization.PermissionDefinition{{
		Permission:  authorization.Permission("plugin.example.hello.view"),
		Scopes:      []authorization.PermissionScope{authorization.PermissionScopeBoard},
		Description: "Fixture plugin permission",
	}}); err != nil {
		t.Fatalf("register fixture plugin permission: %v", err)
	}
	grantStore := authorization.NewGrantStore(db, authorization.WithGrantRegistry(registry))
	authorizer := authorization.NewAuthorizer(
		db,
		authorization.WithPermissionRegistry(registry),
		authorization.WithGrantChecker(grantStore),
	)
	tokenStore := authtokens.NewTokenStore(db)
	apiTokens := access.NewApiTokenService(db, tokenStore, registry, authorizer)
	accessService := access.NewService(db, authorizer)

	router := echo.New()
	authenticator := apiTokenHTTPAuthenticator{
		"admin-token":  admin,
		"member-token": member,
	}
	NewHandler(accessService, apiTokens, registry, authenticator).RegisterRoutes(router)
	return apiTokenHTTPFixture{
		db:         db,
		router:     router,
		admin:      admin,
		member:     member,
		registry:   registry,
		grantStore: grantStore,
	}
}

func newApiTokenHTTPDB(t *testing.T) *postgres.DB {
	t.Helper()
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if strings.TrimSpace(dsn) == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run API token HTTP tests")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	admin, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatalf("open admin connection: %v", err)
	}
	if err := admin.PingContext(ctx); err != nil {
		admin.Close()
		t.Fatalf("ping PostgreSQL: %v", err)
	}
	schema := "actfb_api_token_http_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if len(schema) > 63 {
		admin.Close()
		t.Fatalf("test schema name too long: %q", schema)
	}
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+schema); err != nil {
		admin.Close()
		t.Fatalf("create isolated schema: %v", err)
	}
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cleanupCancel()
		if _, err := admin.ExecContext(cleanupCtx, "DROP SCHEMA IF EXISTS "+schema+" CASCADE"); err != nil {
			t.Errorf("drop isolated schema %s: %v", schema, err)
		}
		admin.Close()
	})

	scopedDSN, err := apiHTTPDSNWithSearchPath(dsn, schema)
	if err != nil {
		t.Fatalf("build scoped DSN: %v", err)
	}
	poolCfg, err := pgxpool.ParseConfig(scopedDSN)
	if err != nil {
		t.Fatalf("parse scoped DSN: %v", err)
	}
	poolCfg.MaxConns = 4
	if poolCfg.ConnConfig.RuntimeParams == nil {
		poolCfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	poolCfg.ConnConfig.RuntimeParams["application_name"] = "actfb_api_token_http_test"
	pool, err := pgxpool.NewWithConfig(ctx, poolCfg)
	if err != nil {
		t.Fatalf("open isolated pool: %v", err)
	}
	sqlDB := stdlib.OpenDBFromPool(pool)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() {
		_ = sqlDB.Close()
		pool.Close()
	})

	migrationDir, err := filepath.Abs(filepath.Join("..", "..", "..", "migrations"))
	if err != nil {
		t.Fatalf("resolve migrations dir: %v", err)
	}
	if err := goose.UpContext(ctx, sqlDB, migrationDir); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}
	return &postgres.DB{Pool: pool, SQL: sqlDB}
}

func apiHTTPDSNWithSearchPath(dsn, schema string) (string, error) {
	u, err := url.Parse(dsn)
	if err != nil {
		return "", err
	}
	if u.Scheme != "postgres" && u.Scheme != "postgresql" {
		return "", errors.New("ACTFB_TEST_POSTGRES_DSN must use postgres:// or postgresql:// URL form")
	}
	query := u.Query()
	query.Set("search_path", schema)
	u.RawQuery = query.Encode()
	return u.String(), nil
}

func insertAPIHTTPUser(t *testing.T, db *postgres.DB, username string, admin bool) *users.User {
	t.Helper()
	rolesSQL := `ARRAY['user']::text[]`
	roles := []string{"user"}
	if admin {
		rolesSQL = `ARRAY['admin','user']::text[]`
		roles = []string{"admin", "user"}
	}
	var id uuid.UUID
	if err := db.Pool.QueryRow(context.Background(), `
		INSERT INTO users (username, email, password, roles, disabled)
		VALUES ($1, $2, 'argon2id-test', `+rolesSQL+`, FALSE)
		RETURNING id
	`, username, username+"@example.test").Scan(&id); err != nil {
		t.Fatalf("insert user %s: %v", username, err)
	}
	return &users.User{ID: id, Username: username, Roles: roles}
}

func doAPIHTTPRequest(t *testing.T, router *echo.Echo, method, path, token string, body any, wantStatus int) []byte {
	t.Helper()
	var reader io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body: %v", err)
		}
		reader = bytes.NewReader(encoded)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	if body != nil {
		req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	}
	if token != "" {
		req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != wantStatus {
		t.Fatalf("%s %s status = %d, want %d: %s", method, path, rec.Code, wantStatus, rec.Body.String())
	}
	return rec.Body.Bytes()
}

func assertAPIErrorCode(t *testing.T, raw []byte, wantCode string) {
	t.Helper()
	var problem map[string]any
	if err := json.Unmarshal(raw, &problem); err != nil {
		t.Fatalf("decode error envelope: %v: %s", err, string(raw))
	}
	if got, _ := problem["code"].(string); got != wantCode {
		t.Fatalf("error code = %q, want %q: %s", got, wantCode, string(raw))
	}
}

func TestApiTokenHTTPCreateReturnsSecretOnceAndListOmitsSecret(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	holderPath := "/api/v2/admin/users/" + f.member.ID.String() + "/api-tokens"

	create := func(name string) map[string]any {
		raw := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", map[string]any{
			"name": name,
			"grants": []map[string]any{{
				"permission": string(authorization.PermissionBoardCreate),
			}},
			"expiresAt": "2030-01-01T00:00:00Z",
		}, http.StatusCreated)
		if strings.Contains(string(raw), "secretHash") || strings.Contains(string(raw), "secret_hash") {
			t.Fatalf("create response exposes secret hash fields: %s", string(raw))
		}
		var created map[string]any
		if err := json.Unmarshal(raw, &created); err != nil {
			t.Fatalf("decode created token: %v: %s", err, string(raw))
		}
		return created
	}

	first := create("agent-one")
	secret1, _ := first["secret"].(string)
	if secret1 == "" {
		t.Fatalf("first create response missing secret: %+v", first)
	}
	if _, err := uuid.Parse(first["uuid"].(string)); err != nil {
		t.Fatalf("created uuid invalid: %v", err)
	}
	if first["name"] != "agent-one" {
		t.Fatalf("created name = %v, want agent-one", first["name"])
	}
	if first["expiresAt"] != "2030-01-01T00:00:00Z" {
		t.Fatalf("created expiresAt = %v, want 2030-01-01T00:00:00Z", first["expiresAt"])
	}
	firstGrants, ok := first["grants"].([]any)
	if !ok || len(firstGrants) != 1 {
		t.Fatalf("created grants = %#v, want one grant", first["grants"])
	}

	second := create("agent-two")
	secret2, _ := second["secret"].(string)
	if secret2 == "" {
		t.Fatalf("second create response missing secret: %+v", second)
	}
	if secret1 == secret2 {
		t.Fatal("two created tokens returned the same secret")
	}

	rawList := doAPIHTTPRequest(t, f.router, http.MethodGet, holderPath, "admin-token", nil, http.StatusOK)
	listText := string(rawList)
	if strings.Contains(listText, secret1) || strings.Contains(listText, secret2) {
		t.Fatalf("list response leaked a plaintext secret: %s", listText)
	}
	if strings.Contains(listText, "secretHash") || strings.Contains(listText, "secret_hash") || strings.Contains(listText, `"secret"`) {
		t.Fatalf("list response leaked secret material: %s", listText)
	}
	var list struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rawList, &list); err != nil {
		t.Fatalf("decode token list: %v: %s", err, listText)
	}
	if len(list.Items) != 2 {
		t.Fatalf("token list items = %d, want 2: %s", len(list.Items), listText)
	}
	for _, item := range list.Items {
		id, _ := item["uuid"].(string)
		full := "actfb_" + id + "_"
		wantPrefix := full[:12]
		if item["prefix"] != wantPrefix {
			t.Fatalf("prefix = %v, want %q", item["prefix"], wantPrefix)
		}
		if _, exists := item["lastUsedAt"]; !exists {
			t.Fatalf("list item missing lastUsedAt: %+v", item)
		}
		if item["lastUsedAt"] != nil {
			t.Fatalf("new token lastUsedAt = %v, want null", item["lastUsedAt"])
		}
		if _, exists := item["revokedAt"]; !exists {
			t.Fatalf("list item missing revokedAt: %+v", item)
		}
		if item["revokedAt"] != nil {
			t.Fatalf("new token revokedAt = %v, want null", item["revokedAt"])
		}
		if _, ok := item["createdAt"].(string); !ok {
			t.Fatalf("list item createdAt = %v, want timestamp", item["createdAt"])
		}
		grants, ok := item["grants"].([]any)
		if !ok || len(grants) != 1 {
			t.Fatalf("list item grants = %#v, want one grant", item["grants"])
		}
	}
}

func TestApiTokenHTTPRequiresBearerAndAdmin(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	holderPath := "/api/v2/admin/users/" + f.member.ID.String() + "/api-tokens"
	validBody := map[string]any{
		"name": "agent",
		"grants": []map[string]any{{
			"permission": string(authorization.PermissionBoardCreate),
		}},
	}
	tokenPath := "/api/v2/admin/api-tokens/" + uuid.NewString()

	for _, tc := range []struct {
		method string
		path   string
		body   any
	}{
		{http.MethodPost, holderPath, validBody},
		{http.MethodGet, holderPath, nil},
		{http.MethodDelete, tokenPath, nil},
		{http.MethodGet, "/api/v2/admin/permissions", nil},
	} {
		raw := doAPIHTTPRequest(t, f.router, tc.method, tc.path, "", tc.body, http.StatusUnauthorized)
		assertAPIErrorCode(t, raw, "UNAUTHORIZED")
		raw = doAPIHTTPRequest(t, f.router, tc.method, tc.path, "member-token", tc.body, http.StatusForbidden)
		assertAPIErrorCode(t, raw, "FORBIDDEN")
	}
}

func TestApiTokenHTTPUnknownHolderAndToken(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	unknownHolder := uuid.NewString()
	holderPath := "/api/v2/admin/users/" + unknownHolder + "/api-tokens"
	validBody := map[string]any{
		"name": "agent",
		"grants": []map[string]any{{
			"permission": string(authorization.PermissionBoardCreate),
		}},
	}

	raw := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", validBody, http.StatusNotFound)
	assertAPIErrorCode(t, raw, "USER_NOT_FOUND")
	raw = doAPIHTTPRequest(t, f.router, http.MethodGet, holderPath, "admin-token", nil, http.StatusNotFound)
	assertAPIErrorCode(t, raw, "USER_NOT_FOUND")

	raw = doAPIHTTPRequest(t, f.router, http.MethodDelete, "/api/v2/admin/api-tokens/"+uuid.NewString(), "admin-token", nil, http.StatusNotFound)
	assertAPIErrorCode(t, raw, "TOKEN_NOT_FOUND")
}

func TestApiTokenHTTPValidationAndConflictErrors(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	holderPath := "/api/v2/admin/users/" + f.member.ID.String() + "/api-tokens"

	emptyName := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", map[string]any{
		"name": "   ",
		"grants": []map[string]any{{
			"permission": string(authorization.PermissionBoardCreate),
		}},
	}, http.StatusUnprocessableEntity)
	assertAPIErrorCode(t, emptyName, "VALIDATION_FAILED")
	if !strings.Contains(string(emptyName), `"field":"name"`) || !strings.Contains(string(emptyName), `"code":"INVALID_VALUE"`) {
		t.Fatalf("empty-name validation body = %s, want field name INVALID_VALUE", string(emptyName))
	}

	noGrants := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", map[string]any{
		"name":   "no-grants",
		"grants": []map[string]any{},
	}, http.StatusUnprocessableEntity)
	assertAPIErrorCode(t, noGrants, "VALIDATION_FAILED")
	if !strings.Contains(string(noGrants), `"field":"grants"`) || !strings.Contains(string(noGrants), `"code":"INVALID_VALUE"`) {
		t.Fatalf("empty-grants validation body = %s, want field grants INVALID_VALUE", string(noGrants))
	}

	pastExpiry := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", map[string]any{
		"name": "past-expiry",
		"grants": []map[string]any{{
			"permission": string(authorization.PermissionBoardCreate),
		}},
		"expiresAt": "2020-01-01T00:00:00Z",
	}, http.StatusUnprocessableEntity)
	assertAPIErrorCode(t, pastExpiry, "VALIDATION_FAILED")
	if !strings.Contains(string(pastExpiry), `"field":"expiresAt"`) || !strings.Contains(string(pastExpiry), `"code":"INVALID_VALUE"`) {
		t.Fatalf("past-expiry validation body = %s, want field expiresAt INVALID_VALUE", string(pastExpiry))
	}

	unknownGrant := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", map[string]any{
		"name": "bad-grant",
		"grants": []map[string]any{{
			"permission": "plugin.example.hello.view",
		}},
	}, http.StatusUnprocessableEntity)
	assertAPIErrorCode(t, unknownGrant, "TOKEN_GRANT_INVALID")

	validBody := map[string]any{
		"name": "duplicate-name",
		"grants": []map[string]any{{
			"permission": string(authorization.PermissionBoardCreate),
		}},
	}
	doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", validBody, http.StatusCreated)
	duplicate := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", validBody, http.StatusConflict)
	assertAPIErrorCode(t, duplicate, "TOKEN_NAME_EXISTS")
}

func TestApiTokenHTTPRevokeThenListShowsRevokedAt(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	holderPath := "/api/v2/admin/users/" + f.member.ID.String() + "/api-tokens"
	rawCreated := doAPIHTTPRequest(t, f.router, http.MethodPost, holderPath, "admin-token", map[string]any{
		"name": "revocable-agent",
		"grants": []map[string]any{{
			"permission": string(authorization.PermissionBoardCreate),
		}},
	}, http.StatusCreated)
	var created map[string]any
	if err := json.Unmarshal(rawCreated, &created); err != nil {
		t.Fatalf("decode created token: %v", err)
	}
	tokenID, _ := created["uuid"].(string)
	if tokenID == "" {
		t.Fatalf("created token missing uuid: %s", string(rawCreated))
	}
	tokenPath := "/api/v2/admin/api-tokens/" + tokenID

	if body := doAPIHTTPRequest(t, f.router, http.MethodDelete, tokenPath, "admin-token", nil, http.StatusNoContent); len(body) != 0 {
		t.Fatalf("revoke response body = %q, want empty", string(body))
	}
	if body := doAPIHTTPRequest(t, f.router, http.MethodDelete, tokenPath, "admin-token", nil, http.StatusNoContent); len(body) != 0 {
		t.Fatalf("second revoke response body = %q, want empty", string(body))
	}

	rawList := doAPIHTTPRequest(t, f.router, http.MethodGet, holderPath, "admin-token", nil, http.StatusOK)
	var list struct {
		Items []map[string]any `json:"items"`
	}
	if err := json.Unmarshal(rawList, &list); err != nil {
		t.Fatalf("decode token list: %v: %s", err, string(rawList))
	}
	if len(list.Items) != 1 {
		t.Fatalf("token list items = %d, want 1: %s", len(list.Items), string(rawList))
	}
	if list.Items[0]["uuid"] != tokenID {
		t.Fatalf("listed uuid = %v, want %s", list.Items[0]["uuid"], tokenID)
	}
	revokedAt, ok := list.Items[0]["revokedAt"].(string)
	if !ok || revokedAt == "" {
		t.Fatalf("revoked token revokedAt = %v, want timestamp: %s", list.Items[0]["revokedAt"], string(rawList))
	}
	var revokeAudits int
	if err := f.db.Pool.QueryRow(context.Background(), `
		SELECT count(*)::int FROM audit_events
		WHERE action = 'api_token.revoke' AND resource_id = $1
	`, tokenID).Scan(&revokeAudits); err != nil {
		t.Fatalf("count revoke audit rows: %v", err)
	}
	if revokeAudits != 1 {
		t.Fatalf("revoke audit rows = %d, want 1 (second DELETE is idempotent)", revokeAudits)
	}
}

func TestApiTokenHTTPCatalogReturnsCorePermissionsOnly(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	if _, ok := f.registry.Lookup(authorization.Permission("plugin.example.hello.view")); !ok {
		t.Fatal("fixture plugin permission is not registered")
	}

	raw := doAPIHTTPRequest(t, f.router, http.MethodGet, "/api/v2/admin/permissions", "admin-token", nil, http.StatusOK)
	var catalog struct {
		Items []struct {
			Permission  string   `json:"permission"`
			Scopes      []string `json:"scopes"`
			Source      string   `json:"source"`
			Description string   `json:"description"`
		} `json:"items"`
	}
	if err := json.Unmarshal(raw, &catalog); err != nil {
		t.Fatalf("decode permission catalog: %v: %s", err, string(raw))
	}
	if len(catalog.Items) != len(authorization.AllPermissions) || len(catalog.Items) != 29 {
		t.Fatalf("catalog items = %d, want %d core permissions", len(catalog.Items), len(authorization.AllPermissions))
	}
	seen := make(map[string]bool, len(catalog.Items))
	for _, item := range catalog.Items {
		if item.Source != "core" {
			t.Fatalf("catalog item %s has source %q, want core", item.Permission, item.Source)
		}
		if item.Permission == "plugin.example.hello.view" {
			t.Fatal("catalog includes a plugin permission")
		}
		if len(item.Scopes) == 0 {
			t.Fatalf("catalog item %s has no scopes", item.Permission)
		}
		if item.Description == "" {
			t.Fatalf("catalog item %s has empty description", item.Permission)
		}
		seen[item.Permission] = true
	}
	for _, permission := range authorization.AllPermissions {
		if !seen[string(permission)] {
			t.Fatalf("catalog missing core permission %s", permission)
		}
	}
}

func TestApiTokenHTTPGrantNotAllowedMapsTo403(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	ctx := context.Background()
	// Member can manage users through an explicit global grant, but does not
	// hold global board.create, so delegating it must be rejected.
	if _, err := f.grantStore.Grant(ctx, authorization.GrantParams{
		UserID:     f.member.ID,
		Permission: authorization.PermissionPlatformUsersManage,
		Scope:      authorization.Scope{},
		GrantedBy:  f.admin.ID,
	}); err != nil {
		t.Fatalf("grant platform.users.manage to member: %v", err)
	}
	raw := doAPIHTTPRequest(t, f.router, http.MethodPost,
		"/api/v2/admin/users/"+f.member.ID.String()+"/api-tokens",
		"member-token",
		map[string]any{
			"name": "not-allowed",
			"grants": []map[string]any{{
				"permission": string(authorization.PermissionBoardCreate),
			}},
		},
		http.StatusForbidden,
	)
	assertAPIErrorCode(t, raw, "TOKEN_GRANT_NOT_ALLOWED")
}

func TestApiTokenHTTPCatalogNilRegistryReturnsError(t *testing.T) {
	f := newApiTokenHTTPFixture(t)
	authorizer := authorization.NewAuthorizer(f.db, authorization.WithPermissionRegistry(f.registry))
	authenticator := apiTokenHTTPAuthenticator{"admin-token": f.admin}

	t.Run("service without registry", func(t *testing.T) {
		router := echo.New()
		apiTokens := access.NewApiTokenService(f.db, authtokens.NewTokenStore(f.db), nil, authorizer)
		NewHandler(access.NewService(f.db, authorizer), apiTokens, f.registry, authenticator).RegisterRoutes(router)
		raw := doAPIHTTPRequest(t, router, http.MethodGet, "/api/v2/admin/permissions", "admin-token", nil, http.StatusInternalServerError)
		assertAPIErrorCode(t, raw, "INTERNAL_ERROR")
	})

	t.Run("handler without registry", func(t *testing.T) {
		router := echo.New()
		apiTokens := access.NewApiTokenService(f.db, authtokens.NewTokenStore(f.db), f.registry, authorizer)
		NewHandler(access.NewService(f.db, authorizer), apiTokens, nil, authenticator).RegisterRoutes(router)
		raw := doAPIHTTPRequest(t, router, http.MethodGet, "/api/v2/admin/permissions", "admin-token", nil, http.StatusInternalServerError)
		assertAPIErrorCode(t, raw, "INTERNAL_ERROR")
	})
}

func TestApiTokenHTTPErrorMapping(t *testing.T) {
	cases := []struct {
		err    error
		status int
		code   string
	}{
		{access.ErrApiTokenNameRequired, http.StatusUnprocessableEntity, "VALIDATION_FAILED"},
		{access.ErrApiTokenExpiresAtInvalid, http.StatusUnprocessableEntity, "VALIDATION_FAILED"},
		{access.ErrApiTokenGrantInvalid, http.StatusUnprocessableEntity, "TOKEN_GRANT_INVALID"},
		{access.ErrApiTokenGrantNotAllowed, http.StatusForbidden, "TOKEN_GRANT_NOT_ALLOWED"},
		{access.ErrApiTokenNotFound, http.StatusNotFound, "TOKEN_NOT_FOUND"},
		{authtokens.ErrTokenNameExists, http.StatusConflict, "TOKEN_NAME_EXISTS"},
	}
	for _, tc := range cases {
		e := echo.New()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v2/admin/permissions", nil)
		c := e.NewContext(req, rec)
		h := &Handler{}
		if err := h.writeServiceError(c, tc.err); err != nil {
			t.Fatalf("%v write: %v", tc.err, err)
		}
		if rec.Code != tc.status {
			t.Fatalf("%v status = %d, want %d: %s", tc.err, rec.Code, tc.status, rec.Body.String())
		}
		assertAPIErrorCode(t, rec.Body.Bytes(), tc.code)
	}
}
