package authtokens

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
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

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// newTestDB creates a uniquely named isolated schema, applies all migrations
// (001-039) with Goose, and returns a live pgx pool. Tests never touch the
// public schema. Set ACTFB_TEST_POSTGRES_DSN to opt in.
func newTestDB(t *testing.T) *postgres.DB {
	t.Helper()

	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if strings.TrimSpace(dsn) == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL authtokens tests")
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

	schema := "actfb_authtokens_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if !strings.HasPrefix(schema, "actfb_authtokens_test_") || len(schema) > 63 {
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

	scopedDSN, err := dsnWithSearchPath(dsn, schema)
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
	poolCfg.ConnConfig.RuntimeParams["application_name"] = "actfb_authtokens_test"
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
		t.Fatalf("apply migrations 001-039: %v", err)
	}

	return &postgres.DB{Pool: pool, SQL: sqlDB}
}

func dsnWithSearchPath(dsn, schema string) (string, error) {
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

func insertUser(t *testing.T, db *postgres.DB, username string) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	if err := db.Pool.QueryRow(context.Background(), `
		INSERT INTO users (username, email, password, roles, disabled)
		VALUES ($1, $2, 'argon2id-test', ARRAY['user']::text[], false)
		RETURNING id
	`, username, username+"@example.test").Scan(&id); err != nil {
		t.Fatalf("insert user %s: %v", username, err)
	}
	return id
}

func testToken(userID, createdBy uuid.UUID, name string, grants []TokenGrant) Token {
	secretHash := make([]byte, 32)
	copy(secretHash, name)
	return Token{
		ID:         uuid.New(),
		UserID:     userID,
		Name:       name,
		SecretHash: secretHash,
		Grants:     grants,
		CreatedBy:  createdBy,
		CreatedAt:  time.Now().UTC().Truncate(time.Microsecond),
	}
}

func TestTokenStoreCreateListAndFind(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	boardID := uuid.New()
	moduleID := uuid.New()
	expiresAt := time.Now().UTC().Add(24 * time.Hour).Truncate(time.Microsecond)
	older := testToken(user, admin, "older", []TokenGrant{
		{Permission: "board.read", BoardID: &boardID},
		{Permission: "module.tasks.manage", BoardID: &boardID, ModuleID: &moduleID},
	})
	older.CreatedAt = time.Now().UTC().Add(-2 * time.Hour).Truncate(time.Microsecond)
	older.ExpiresAt = &expiresAt
	if err := store.Create(ctx, older); err != nil {
		t.Fatalf("create older token: %v", err)
	}

	newer := testToken(user, admin, "newer", []TokenGrant{
		{Permission: "board.create"},
	})
	newer.CreatedAt = time.Now().UTC().Add(-1 * time.Hour).Truncate(time.Microsecond)
	if err := store.Create(ctx, newer); err != nil {
		t.Fatalf("create newer token: %v", err)
	}

	listed, err := store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list tokens: %v", err)
	}
	if len(listed) != 2 {
		t.Fatalf("listed tokens = %d, want 2", len(listed))
	}
	if listed[0].ID != newer.ID || listed[1].ID != older.ID {
		t.Fatalf("list order = [%s, %s], want [newer %s, older %s]", listed[0].Name, listed[1].Name, newer.Name, older.Name)
	}
	got := listed[1]
	if got.UserID != user || got.Name != "older" || got.CreatedBy != admin {
		t.Fatalf("unexpected listed token: %+v", got)
	}
	if !bytes.Equal(got.SecretHash, older.SecretHash) {
		t.Fatalf("secret hash round-trip = %x, want %x", got.SecretHash, older.SecretHash)
	}
	if !got.CreatedAt.Equal(older.CreatedAt) {
		t.Fatalf("created_at = %s, want %s", got.CreatedAt, older.CreatedAt)
	}
	if got.ExpiresAt == nil || !got.ExpiresAt.Equal(expiresAt) {
		t.Fatalf("expires_at = %v, want %s", got.ExpiresAt, expiresAt)
	}
	if got.LastUsedAt != nil || got.RevokedAt != nil {
		t.Fatalf("fresh token last_used_at=%v revoked_at=%v, want nil", got.LastUsedAt, got.RevokedAt)
	}
	if len(got.Grants) != 2 || got.Grants[0].Permission != "board.read" || got.Grants[0].BoardID == nil || *got.Grants[0].BoardID != boardID {
		t.Fatalf("grants round-trip = %+v", got.Grants)
	}
	if got.Grants[1].ModuleID == nil || *got.Grants[1].ModuleID != moduleID {
		t.Fatalf("module grant round-trip = %+v", got.Grants[1])
	}

	found, err := store.FindLiveByTokenID(ctx, older.ID)
	if err != nil {
		t.Fatalf("find live token: %v", err)
	}
	if found.ID != older.ID || found.Name != older.Name || len(found.Grants) != 2 {
		t.Fatalf("unexpected found token: %+v", found)
	}
	if !bytes.Equal(found.SecretHash, older.SecretHash) {
		t.Fatalf("found secret hash = %x, want %x", found.SecretHash, older.SecretHash)
	}

	// A token with no grants round-trips as an empty JSON array.
	empty := testToken(user, admin, "empty-grants", nil)
	if err := store.Create(ctx, empty); err != nil {
		t.Fatalf("create token with nil grants: %v", err)
	}
	foundEmpty, err := store.FindLiveByTokenID(ctx, empty.ID)
	if err != nil {
		t.Fatalf("find empty-grants token: %v", err)
	}
	if len(foundEmpty.Grants) != 0 {
		t.Fatalf("empty grants round-trip = %+v, want none", foundEmpty.Grants)
	}
}

func TestTokenStoreRevokeIdempotent(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	token := testToken(user, admin, "revocable", []TokenGrant{{Permission: "board.read"}})
	if err := store.Create(ctx, token); err != nil {
		t.Fatalf("create token: %v", err)
	}
	if err := store.Revoke(ctx, token.ID); err != nil {
		t.Fatalf("first revoke: %v", err)
	}
	listed, err := store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list after revoke: %v", err)
	}
	if len(listed) != 1 || listed[0].RevokedAt == nil {
		t.Fatalf("token not revoked: %+v", listed)
	}
	firstRevokedAt := *listed[0].RevokedAt

	time.Sleep(10 * time.Millisecond)
	if err := store.Revoke(ctx, token.ID); err != nil {
		t.Fatalf("second revoke: %v", err)
	}
	listed, err = store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list after second revoke: %v", err)
	}
	if listed[0].RevokedAt == nil || !listed[0].RevokedAt.Equal(firstRevokedAt) {
		t.Fatalf("revoked_at changed on second revoke: first=%s second=%v", firstRevokedAt, listed[0].RevokedAt)
	}
}

func TestTokenStoreFindLiveRejectsRevokedExpiredUnknown(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	revoked := testToken(user, admin, "revoked", nil)
	if err := store.Create(ctx, revoked); err != nil {
		t.Fatalf("create revoked token: %v", err)
	}
	if err := store.Revoke(ctx, revoked.ID); err != nil {
		t.Fatalf("revoke token: %v", err)
	}
	if _, err := store.FindLiveByTokenID(ctx, revoked.ID); !errors.Is(err, ErrTokenNotFound) {
		t.Fatalf("find revoked token = %v, want ErrTokenNotFound", err)
	}

	expiredAt := time.Now().UTC().Add(-time.Minute)
	expired := testToken(user, admin, "expired", nil)
	expired.ExpiresAt = &expiredAt
	if err := store.Create(ctx, expired); err != nil {
		t.Fatalf("create expired token: %v", err)
	}
	if _, err := store.FindLiveByTokenID(ctx, expired.ID); !errors.Is(err, ErrTokenNotFound) {
		t.Fatalf("find expired token = %v, want ErrTokenNotFound", err)
	}

	if _, err := store.FindLiveByTokenID(ctx, uuid.New()); !errors.Is(err, ErrTokenNotFound) {
		t.Fatalf("find unknown token = %v, want ErrTokenNotFound", err)
	}

	live := testToken(user, admin, "live", nil)
	future := time.Now().UTC().Add(time.Hour)
	live.ExpiresAt = &future
	if err := store.Create(ctx, live); err != nil {
		t.Fatalf("create live token: %v", err)
	}
	if _, err := store.FindLiveByTokenID(ctx, live.ID); err != nil {
		t.Fatalf("find live token: %v", err)
	}
}

func TestTokenStoreUniqueLiveNameIndex(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	other := insertUser(t, db, "other-holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	first := testToken(user, admin, "agent", nil)
	if err := store.Create(ctx, first); err != nil {
		t.Fatalf("create first token: %v", err)
	}
	duplicate := testToken(user, admin, "agent", nil)
	if err := store.Create(ctx, duplicate); err == nil {
		t.Fatal("second live token with the same (user_id, name) was accepted")
	} else if !errors.Is(err, ErrTokenNameExists) {
		t.Fatalf("duplicate live token error = %v, want ErrTokenNameExists", err)
	}

	// The same name is allowed for a different user.
	otherToken := testToken(other, admin, "agent", nil)
	if err := store.Create(ctx, otherToken); err != nil {
		t.Fatalf("create same name for other user: %v", err)
	}

	// Revoking frees the name for reuse by the same user.
	if err := store.Revoke(ctx, first.ID); err != nil {
		t.Fatalf("revoke first token: %v", err)
	}
	reused := testToken(user, admin, "agent", nil)
	if err := store.Create(ctx, reused); err != nil {
		t.Fatalf("reuse name after revocation: %v", err)
	}
	listed, err := store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list tokens: %v", err)
	}
	if len(listed) != 2 {
		t.Fatalf("listed tokens after reuse = %d, want 2", len(listed))
	}
}

func TestTokenStoreExpiredTokenFreesName(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	past := time.Now().UTC().Add(-time.Minute)
	expired := testToken(user, admin, "reusable-agent", []TokenGrant{{Permission: "board.read"}})
	expired.ExpiresAt = &past
	if err := store.Create(ctx, expired); err != nil {
		t.Fatalf("create expired token: %v", err)
	}

	reused := testToken(user, admin, "reusable-agent", []TokenGrant{{Permission: "board.read"}})
	future := time.Now().UTC().Add(time.Hour)
	reused.ExpiresAt = &future
	if err := store.Create(ctx, reused); err != nil {
		t.Fatalf("reuse name after expiry: %v", err)
	}

	listed, err := store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list tokens: %v", err)
	}
	if len(listed) != 2 {
		t.Fatalf("listed tokens after expiry reuse = %d, want 2", len(listed))
	}
	for _, token := range listed {
		if token.ID == expired.ID && token.RevokedAt == nil {
			t.Fatalf("expired predecessor %s was not retired when its name was reused", token.ID)
		}
		if token.ID == reused.ID && token.RevokedAt != nil {
			t.Fatalf("new live token %s unexpectedly revoked", token.ID)
		}
	}
	if _, err := store.FindLiveByTokenID(ctx, reused.ID); err != nil {
		t.Fatalf("reused token not live: %v", err)
	}
}

func TestTokenStoreCreateRequiresID(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	missing := testToken(user, admin, "no-id", nil)
	missing.ID = uuid.Nil
	if err := store.Create(ctx, missing); !errors.Is(err, ErrTokenIDRequired) {
		t.Fatalf("create with zero id = %v, want ErrTokenIDRequired", err)
	}
	listed, err := store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list tokens: %v", err)
	}
	if len(listed) != 0 {
		t.Fatalf("zero-id create inserted %d rows, want 0", len(listed))
	}
}

func TestTokenStoreNilDatabase(t *testing.T) {
	ctx := context.Background()
	var nilStore *TokenStore
	store := NewTokenStore(nil)
	validID := uuid.New()
	for name, call := range map[string]func() error{
		"create": func() error {
			return store.Create(ctx, Token{ID: validID})
		},
		"list": func() error {
			_, err := store.ListForUser(ctx, uuid.New())
			return err
		},
		"revoke": func() error {
			return store.Revoke(ctx, uuid.New())
		},
		"find": func() error {
			_, err := store.FindLiveByTokenID(ctx, uuid.New())
			return err
		},
		"nil receiver create": func() error {
			return nilStore.Create(ctx, Token{ID: validID})
		},
	} {
		if err := call(); !errors.Is(err, ErrNoDatabase) {
			t.Fatalf("%s with nil database = %v, want ErrNoDatabase", name, err)
		}
	}
}
