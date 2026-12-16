package postgres

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgerrcode"
	"github.com/pressly/goose/v3"
	_ "github.com/jackc/pgx/v5/stdlib"
)

// TestMigrationsArtifacts is opt-in: it exercises the agent-pack artifact,
// upload, build and operation contracts from migration 023 and proves down to
// 022 removes them while re-up restores.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsArtifacts -v
func TestMigrationsArtifacts(t *testing.T) {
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
	if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
		t.Fatalf("version = %d (%v), want %d", v, err, latestVersion)
	}

	ownerID := mustSeedProjectUser(t, db)

	var projectID string
	if err := db.QueryRowContext(ctx, `INSERT INTO projects (owner_id, slug, name, kind, access_scope, repo_path) VALUES ($1, 'art', 'Artifacts', 'ENVIRONMENT', 'PRIVATE', 'p/art.git') RETURNING id`, ownerID).Scan(&projectID); err != nil {
		t.Fatalf("insert project: %v", err)
	}

	// Artifact digest is unique per project with a strict sha256 form.
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO artifacts (project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind)
		 VALUES ('%s', 'sha256:%s', 'application/vnd.oci.image.manifest.v1+json', 1024, 1024, 'build')`, projectID, strings.Repeat("ab", 32))); err != nil {
		t.Fatalf("insert artifact: %v", err)
	}
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO artifacts (project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind)
		 VALUES ('%s', 'sha256:%s', 'application/vnd.oci.image.manifest.v1+json', 1024, 1024, 'build')`, projectID, strings.Repeat("ab", 32)),
		pgerrcode.UniqueViolation)
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO artifacts (project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind)
		 VALUES ('%s', 'not-a-digest', 'application/octet-stream', 1, 1, 'build')`, projectID),
		pgerrcode.CheckViolation)

	// Build jobs carry input hash, scope and a strict job state machine.
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO build_jobs (project_id, input_hash, scope, state)
		 VALUES ('%s', '%s', 'author', 'QUEUED')`, projectID, strings.Repeat("12", 32))); err != nil {
		t.Fatalf("insert build job: %v", err)
	}
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO build_jobs (project_id, input_hash, scope, state)
		 VALUES ('%s', '%s', 'robot', 'QUEUED')`, projectID, strings.Repeat("13", 32)),
		pgerrcode.CheckViolation)
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO build_jobs (project_id, input_hash, scope, state)
		 VALUES ('%s', '%s', 'author', 'THINKING')`, projectID, strings.Repeat("14", 32)),
		pgerrcode.CheckViolation)

	// Uploads reserve quota with an expiry in the future.
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO uploads (principal_id, kind, quota_bytes, expires_at)
		 VALUES ('%s', 'package', 1024, NOW() - INTERVAL '1 hour')`, ownerID),
		pgerrcode.CheckViolation)
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO uploads (principal_id, kind, quota_bytes, expires_at)
		 VALUES ('%s', 'package', 1024, NOW() + INTERVAL '1 hour')`, ownerID)); err != nil {
		t.Fatalf("insert upload: %v", err)
	}

	// Operations follow the shared async state machine with cleanup status.
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO operations (kind, state) VALUES ('BUILD', 'WISHING')`),
		pgerrcode.CheckViolation)
	if _, err := db.ExecContext(ctx, `INSERT INTO operations (kind, state, cleanup_state) VALUES ('BUILD', 'RUNNING', 'PENDING')`); err != nil {
		t.Fatalf("insert operation: %v", err)
	}

	t.Run("down 022 removes artifact tables and up restores", func(t *testing.T) {
		if err := goose.DownToContext(ctx, db, migrationDir, 22); err != nil {
			t.Fatalf("down to 22: %v", err)
		}
		for _, table := range []string{"artifacts", "build_jobs", "uploads", "operations"} {
			if projectTableExists(t, db, table) {
				t.Fatalf("%s still exists after down to 22", table)
			}
		}
		if err := goose.UpContext(ctx, db, migrationDir); err != nil {
			t.Fatalf("re-up: %v", err)
		}
		if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
			t.Fatalf("version after re-up = %d (%v), want %d", v, err, latestVersion)
		}
	})
}
