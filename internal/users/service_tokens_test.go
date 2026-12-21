package users

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"errors"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/nrf24l01/actfb/internal/authtokens"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// newTokenTestDB creates a uniquely named isolated schema, applies all
// migrations with Goose, and returns a live pgx pool. Tests never touch the
// public schema. Set ACTFB_TEST_POSTGRES_DSN to opt in.
func newTokenTestDB(t *testing.T) *postgres.DB {
	t.Helper()

	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if strings.TrimSpace(dsn) == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL users token tests")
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

	schema := "actfb_users_tokens_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if !strings.HasPrefix(schema, "actfb_users_tokens_test_") || len(schema) > 63 {
		admin.Close()
		t.Fatalf("refusing unsafe test schema name %q", schema)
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

	scopedDSN, err := tokenDSNWithSearchPath(dsn, schema)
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
	poolCfg.ConnConfig.RuntimeParams["application_name"] = "actfb_users_tokens_test"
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

	migrationDir, err := filepath.Abs(filepath.Join("..", "..", "migrations"))
	if err != nil {
		t.Fatalf("resolve migrations dir: %v", err)
	}
	if _, err := os.Stat(filepath.Join(migrationDir, "039_api_tokens.sql")); err != nil {
		t.Fatalf("migration 039_api_tokens.sql is missing: %v", err)
	}
	if err := goose.UpContext(ctx, sqlDB, migrationDir); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}

	return &postgres.DB{Pool: pool, SQL: sqlDB}
}

func tokenDSNWithSearchPath(dsn, schema string) (string, error) {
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

func insertTokenTestUser(t *testing.T, db *postgres.DB, username string, disabled bool) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := db.Pool.QueryRow(context.Background(), `
		INSERT INTO users (username, email, password, roles, disabled)
		VALUES ($1, $2, 'argon2id-test', ARRAY['user']::text[], $3)
		RETURNING id
	`, username, username+"@example.test", disabled).Scan(&id); err != nil {
		t.Fatalf("insert user %s: %v", username, err)
	}
	return id
}

func createTokenTestToken(
	t *testing.T,
	store *authtokens.TokenStore,
	holder uuid.UUID,
	name, secret string,
	expiresAt *time.Time,
) authtokens.Token {
	t.Helper()
	sum := sha256.Sum256([]byte(secret))
	token := authtokens.Token{
		ID:         uuid.New(),
		UserID:     holder,
		Name:       name,
		SecretHash: sum[:],
		CreatedBy:  holder,
		ExpiresAt:  expiresAt,
	}
	if err := store.Create(context.Background(), token); err != nil {
		t.Fatalf("create token %s: %v", name, err)
	}
	return token
}

func rawAPIToken(id uuid.UUID, secret string) string {
	return apiTokenPrefix + id.String() + "_" + secret
}

func TestAuthenticateAPITokenWithRealStore(t *testing.T) {
	db := newTokenTestDB(t)
	ctx := context.Background()
	cfg := testConfig()
	tokenStore := authtokens.NewTokenStore(db)
	service := NewUserService(db, cfg, nil, tokenStore)

	t.Run("valid token authenticates holder and token id", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-valid", false)
		token := createTokenTestToken(t, tokenStore, holder, "valid", "valid-secret", nil)

		user, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(token.ID, "valid-secret"))
		if err != nil {
			t.Fatalf("authenticate valid token: %v", err)
		}
		if user == nil || user.ID != holder || user.Username != "holder-valid" {
			t.Fatalf("authenticated user = %+v, want holder %s", user, holder)
		}
		if authCtx.TokenID != token.ID {
			t.Fatalf("AuthContext.TokenID = %s, want %s", authCtx.TokenID, token.ID)
		}
		var lastUsed *time.Time
		if err := db.Pool.QueryRow(ctx, `SELECT last_used_at FROM api_tokens WHERE id = $1`, token.ID).Scan(&lastUsed); err != nil {
			t.Fatalf("load last_used_at: %v", err)
		}
		if lastUsed == nil {
			t.Fatal("last_used_at was not touched after successful token authentication")
		}
	})

	t.Run("wrong secret is unauthorized and does not touch last_used_at", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-wrong-secret", false)
		token := createTokenTestToken(t, tokenStore, holder, "wrong-secret", "correct-secret", nil)

		user, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(token.ID, "wrong-secret"))
		if !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("wrong secret error = %v, want ErrUnauthorized", err)
		}
		if user != nil || authCtx.TokenID != uuid.Nil {
			t.Fatalf("wrong secret returned user=%+v authCtx=%+v, want zero values", user, authCtx)
		}
		var lastUsed *time.Time
		if err := db.Pool.QueryRow(ctx, `SELECT last_used_at FROM api_tokens WHERE id = $1`, token.ID).Scan(&lastUsed); err != nil {
			t.Fatalf("load last_used_at: %v", err)
		}
		if lastUsed != nil {
			t.Fatalf("last_used_at = %v after failed auth, want nil", lastUsed)
		}
	})

	t.Run("revoked token is unauthorized", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-revoked", false)
		token := createTokenTestToken(t, tokenStore, holder, "revoked", "revoked-secret", nil)
		if err := tokenStore.Revoke(ctx, token.ID); err != nil {
			t.Fatalf("revoke token: %v", err)
		}

		user, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(token.ID, "revoked-secret"))
		if !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("revoked token error = %v, want ErrUnauthorized", err)
		}
		if user != nil || authCtx.TokenID != uuid.Nil {
			t.Fatalf("revoked token returned user=%+v authCtx=%+v, want zero values", user, authCtx)
		}
	})

	t.Run("expired token is unauthorized", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-expired", false)
		expiredAt := time.Now().UTC().Add(-time.Minute)
		token := createTokenTestToken(t, tokenStore, holder, "expired", "expired-secret", &expiredAt)

		user, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(token.ID, "expired-secret"))
		if !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("expired token error = %v, want ErrUnauthorized", err)
		}
		if user != nil || authCtx.TokenID != uuid.Nil {
			t.Fatalf("expired token returned user=%+v authCtx=%+v, want zero values", user, authCtx)
		}
	})

	t.Run("disabled holder is unauthorized despite valid secret", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-disabled", true)
		token := createTokenTestToken(t, tokenStore, holder, "disabled", "disabled-secret", nil)

		user, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(token.ID, "disabled-secret"))
		if !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("disabled holder error = %v, want ErrUnauthorized", err)
		}
		if user != nil || authCtx.TokenID != uuid.Nil {
			t.Fatalf("disabled holder returned user=%+v authCtx=%+v, want zero values", user, authCtx)
		}
		var lastUsed *time.Time
		if err := db.Pool.QueryRow(ctx, `SELECT last_used_at FROM api_tokens WHERE id = $1`, token.ID).Scan(&lastUsed); err != nil {
			t.Fatalf("load last_used_at: %v", err)
		}
		if lastUsed != nil {
			t.Fatalf("last_used_at = %v after disabled-holder failure, want nil", lastUsed)
		}
	})

	t.Run("token survives holder auth_version bump", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-version-bump", false)
		token := createTokenTestToken(t, tokenStore, holder, "version-bump", "version-secret", nil)
		if _, err := db.Pool.Exec(ctx, `UPDATE users SET auth_version = auth_version + 1 WHERE id = $1`, holder); err != nil {
			t.Fatalf("bump auth_version: %v", err)
		}

		user, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(token.ID, "version-secret"))
		if err != nil {
			t.Fatalf("token auth after auth_version bump: %v", err)
		}
		if user == nil || user.ID != holder || user.AuthVersion != 1 {
			t.Fatalf("authenticated user = %+v, want holder %s with auth_version 1", user, holder)
		}
		if authCtx.TokenID != token.ID {
			t.Fatalf("AuthContext.TokenID = %s, want %s", authCtx.TokenID, token.ID)
		}
	})

	t.Run("malformed actfb strings are unauthorized", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-malformed", false)
		token := createTokenTestToken(t, tokenStore, holder, "malformed", "malformed-secret", nil)

		malformed := []struct {
			name  string
			token string
		}{
			{name: "two parts", token: "actfb_" + token.ID.String()},
			{name: "bad uuid", token: "actfb_not-a-uuid_malformed-secret"},
			{name: "empty secret", token: "actfb_" + token.ID.String() + "_"},
			{name: "unknown token id", token: rawAPIToken(uuid.New(), "malformed-secret")},
			{name: "empty uuid", token: "actfb__malformed-secret"},
		}
		for _, tt := range malformed {
			t.Run(tt.name, func(t *testing.T) {
				user, authCtx, err := service.AuthenticateAccessToken(ctx, tt.token)
				if !errors.Is(err, ErrUnauthorized) {
					t.Fatalf("malformed token error = %v, want ErrUnauthorized", err)
				}
				if user != nil || authCtx.TokenID != uuid.Nil {
					t.Fatalf("malformed token returned user=%+v authCtx=%+v, want zero values", user, authCtx)
				}
			})
		}
	})

	t.Run("secret containing underscore authenticates", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-underscore-secret", false)
		secret := "ab_cd_ef"
		token := createTokenTestToken(t, tokenStore, holder, "underscore-secret", secret, nil)

		user, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(token.ID, secret))
		if err != nil {
			t.Fatalf("authenticate token with underscore secret: %v", err)
		}
		if user == nil || user.ID != holder {
			t.Fatalf("authenticated user = %+v, want holder %s", user, holder)
		}
		if authCtx.TokenID != token.ID {
			t.Fatalf("AuthContext.TokenID = %s, want %s", authCtx.TokenID, token.ID)
		}
	})

	t.Run("missing underscore after uuid is unauthorized", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-no-secret", false)
		token := createTokenTestToken(t, tokenStore, holder, "no-secret", "no-secret-value", nil)

		user, authCtx, err := service.AuthenticateAccessToken(ctx, "actfb_"+token.ID.String())
		if !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("token without secret separator error = %v, want ErrUnauthorized", err)
		}
		if user != nil || authCtx.TokenID != uuid.Nil {
			t.Fatalf("token without secret returned user=%+v authCtx=%+v, want zero values", user, authCtx)
		}
	})

	t.Run("non-prefixed token still takes JWT path", func(t *testing.T) {
		holder := insertTokenTestUser(t, db, "holder-jwt", false)
		jwtToken, err := signAccessToken(holder, 0, cfg.JWT.Access.Secret, 15*time.Minute, time.Now())
		if err != nil {
			t.Fatalf("sign jwt: %v", err)
		}

		user, authCtx, err := service.AuthenticateAccessToken(ctx, jwtToken)
		if err != nil {
			t.Fatalf("authenticate jwt: %v", err)
		}
		if user == nil || user.ID != holder {
			t.Fatalf("authenticated user = %+v, want holder %s", user, holder)
		}
		if authCtx.TokenID != uuid.Nil {
			t.Fatalf("AuthContext.TokenID = %s for jwt, want zero", authCtx.TokenID)
		}

		if _, _, err := service.AuthenticateAccessToken(ctx, "not-an-actfb-token"); !errors.Is(err, ErrUnauthorized) {
			t.Fatalf("non-prefixed garbage error = %v, want ErrUnauthorized", err)
		}
	})
}

type countingTokenAuthenticator struct {
	token   *authtokens.Token
	findErr error
	touches int
}

func (c *countingTokenAuthenticator) FindLiveByTokenID(_ context.Context, tokenID uuid.UUID) (*authtokens.Token, error) {
	if c.findErr != nil {
		return nil, c.findErr
	}
	if c.token == nil || c.token.ID != tokenID {
		return nil, authtokens.ErrTokenNotFound
	}
	return c.token, nil
}

func (c *countingTokenAuthenticator) TouchLastUsed(_ context.Context, _ uuid.UUID) error {
	c.touches++
	return nil
}

func TestAuthenticateAPITokenThrottlesLastUsedTouch(t *testing.T) {
	store := newFakeStore()
	service := newUserService(store, testConfigInstantAccess(), nil, slog.Default())
	ctx := context.Background()

	registered, err := service.Register(ctx, RegisterInput{
		Username: "throttle",
		Email:    "throttle@example.test",
		Password: "correct horse battery",
	})
	if err != nil {
		t.Fatalf("register: %v", err)
	}

	secret := "throttle-secret"
	sum := sha256.Sum256([]byte(secret))
	tokenID := uuid.New()
	auth := &countingTokenAuthenticator{
		token: &authtokens.Token{
			ID:         tokenID,
			UserID:     registered.User.ID,
			Name:       "throttle",
			SecretHash: sum[:],
		},
	}
	service.tokens = auth

	if _, _, err := service.AuthenticateAccessToken(ctx, rawAPIToken(tokenID, "wrong-secret")); !errors.Is(err, ErrUnauthorized) {
		t.Fatalf("wrong secret error = %v, want ErrUnauthorized", err)
	}
	if auth.touches != 0 {
		t.Fatalf("touches after failed auth = %d, want 0", auth.touches)
	}

	for i := 0; i < 3; i++ {
		if _, authCtx, err := service.AuthenticateAccessToken(ctx, rawAPIToken(tokenID, secret)); err != nil {
			t.Fatalf("auth attempt %d: %v", i, err)
		} else if authCtx.TokenID != tokenID {
			t.Fatalf("auth attempt %d TokenID = %s, want %s", i, authCtx.TokenID, tokenID)
		}
	}
	if auth.touches != 1 {
		t.Fatalf("touches within 60s = %d, want 1", auth.touches)
	}
}
