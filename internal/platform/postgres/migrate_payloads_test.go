package postgres

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/pressly/goose/v3"
	_ "github.com/jackc/pgx/v5/stdlib"
)

// TestMigrationsBuildPayloads exercises migration 030: the durable build
// input payload (tree + recipe) keyed by the build input hash, so a worker
// can resolve exactly what to build without trusting the queue message.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsBuildPayloads -v
func TestMigrationsBuildPayloads(t *testing.T) {
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run the real PostgreSQL migration test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	admin, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatalf("open admin dsn: %v", err)
	}
	schema := "actfb_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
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
	db, err := sql.Open("pgx", scopedDSN)
	if err != nil {
		t.Fatalf("open isolated schema connection: %v", err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })

	migrationDir, err := filepath.Abs(filepath.Join("..", "..", "..", "migrations"))
	if err != nil {
		t.Fatalf("resolve migrations dir: %v", err)
	}
	if err := goose.UpContext(ctx, db, migrationDir); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}
	latestVersion := latestMigrationVersion(t, migrationDir)

	ownerID := mustSeedProjectUser(t, db)
	inputHash := strings.Repeat("ab", 32)
	payload := `{"tree":{"Dockerfile":{"path":"Dockerfile","mode":"100644","contentBase64":"RlJPTSBhbHBpbmU6My4yMA=="}},
		"recipe":{"dockerfile":"Dockerfile","context":"."},"platform":"linux/amd64"}`

	// The payload row is keyed by the input hash: one durable copy per input.
	if _, err := db.ExecContext(ctx, `
		INSERT INTO build_payloads (input_hash, project_id, payload, created_by)
		VALUES ($1, NULL, $2::jsonb, $3)
	`, inputHash, payload, ownerID); err != nil {
		t.Fatalf("insert payload: %v", err)
	}
	expectSQLStateProjects(t, db, `
		INSERT INTO build_payloads (input_hash, project_id, payload, created_by)
		VALUES ('`+inputHash+`', NULL, '{}'::jsonb, '`+ownerID+`')
	`, "23505")

	// Malformed payload hash is refused.
	expectSQLStateProjects(t, db, `
		INSERT INTO build_payloads (input_hash, project_id, payload, created_by)
		VALUES ('not-a-hash', NULL, '{}'::jsonb, '`+ownerID+`')
	`, "23514")

	// Down removes the table; up restores.
	if err := goose.DownToContext(ctx, db, migrationDir, 29); err != nil {
		t.Fatalf("down to 29: %v", err)
	}
	if projectTableExists(t, db, "build_payloads") {
		t.Fatal("build_payloads still exists after down to 29")
	}
	if err := goose.UpContext(ctx, db, migrationDir); err != nil {
		t.Fatalf("re-up: %v", err)
	}
	if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
		t.Fatalf("version after re-up = %d (%v), want %d", v, err, latestVersion)
	}
}
