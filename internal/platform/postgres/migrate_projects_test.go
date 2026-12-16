package postgres

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgerrcode"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/pressly/goose/v3"
	_ "github.com/jackc/pgx/v5/stdlib"
)

// TestMigrationsProjects is opt-in: it applies every migration into an isolated
// schema, exercises the agent-pack project/draft/release/commit contracts from
// migration 022 and proves a down to 021 removes the new tables while re-up
// restores them.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsProjects -v
func TestMigrationsProjects(t *testing.T) {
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

	seedUser := mustSeedProjectUser(t, db)

	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO projects (owner_id, slug, name, kind, access_scope, repo_path) VALUES ('%s', 'dup', 'D', 'TASK', 'PRIVATE', 'p/dup.git'), ('%s', 'dup', 'D', 'TASK', 'PRIVATE', 'p/dup.git')`, seedUser, seedUser),
		pgerrcode.UniqueViolation)
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO projects (owner_id, slug, name, kind, access_scope, repo_path) VALUES ('%s', 'bad slug!', 'Bad', 'TASK', 'PRIVATE', 'p/bad.git')`, seedUser),
		pgerrcode.CheckViolation)

	var projectID string
	if err := db.QueryRowContext(ctx, `INSERT INTO projects (owner_id, slug, name, kind, access_scope, repo_path) VALUES ($1, 'welcome', 'Welcome', 'TASK', 'PRIVATE', 'p/welcome.git') RETURNING id`, seedUser).Scan(&projectID); err != nil {
		t.Fatalf("insert project: %v", err)
	}

	// Release uniqueness: (project_id, version).
	if _, err := db.ExecContext(ctx, `INSERT INTO project_releases (project_id, version, commit_sha, notes) VALUES ($1, 1, repeat('a', 40), '')`, projectID); err != nil {
		t.Fatalf("insert release 1: %v", err)
	}
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO project_releases (project_id, version, commit_sha, notes) VALUES ('%s', 1, repeat('b', 40), '')`, projectID),
		pgerrcode.UniqueViolation)

	// Commit rows must reference a 40/64 hex sha.
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO project_commits (project_id, commit_sha, note, tree_digest) VALUES ('%s', 'zzz', '', 'deadbeefdeadbeef')`, projectID),
		pgerrcode.CheckViolation)
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO project_commits (project_id, commit_sha, note, tree_digest) VALUES ('%s', '%s', 'note', 'deadbeefdeadbeef')`, projectID, "b8a9c7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0")); err != nil {
		t.Fatalf("insert commit: %v", err)
	}

	// Draft: one shared active draft per project.
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO project_drafts (project_id, revision) VALUES ('%s', 1)`, projectID)); err != nil {
		t.Fatalf("insert draft: %v", err)
	}
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO project_drafts (project_id, revision) VALUES ('%s', 2)`, projectID),
		pgerrcode.UniqueViolation)

	t.Run("grants enforce level and principal", func(t *testing.T) {
		expectSQLStateProjects(t, db, fmt.Sprintf(
			`INSERT INTO project_grants (project_id, grantee_type, grantee_id, level, created_by) VALUES ('%s', 'ROBOT', gen_random_uuid(), 'USE', '%s')`, projectID, seedUser),
			pgerrcode.CheckViolation)
		expectSQLStateProjects(t, db, fmt.Sprintf(
			`INSERT INTO project_grants (project_id, grantee_type, grantee_id, level, created_by) VALUES ('%s', 'USER', gen_random_uuid(), 'NOPE', '%s')`, projectID, seedUser),
			pgerrcode.CheckViolation)
		if _, err := db.ExecContext(ctx, fmt.Sprintf(
			`INSERT INTO project_grants (project_id, grantee_type, grantee_id, level, created_by) VALUES ('%s', 'USER', '%s', 'READ_SOURCE', '%s')`, projectID, seedUser, seedUser)); err != nil {
			t.Fatalf("insert grant: %v", err)
		}
	})

	t.Run("down 021 removes project tables and up restores", func(t *testing.T) {
		if err := goose.DownToContext(ctx, db, migrationDir, 21); err != nil {
			t.Fatalf("down to 21: %v", err)
		}
		for _, table := range []string{"projects", "project_grants", "project_commits", "project_releases", "project_drafts"} {
			if projectTableExists(t, db, table) {
				t.Fatalf("%s still exists after down to 21", table)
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

// expectSQLStateProjects asserts that one statement fails with the expected
// SQLSTATE. An empty expected state means the statement must succeed.
func expectSQLStateProjects(t *testing.T, db *sql.DB, query, sqlState string) {
	t.Helper()
	_, err := db.ExecContext(context.Background(), query)
	if sqlState == "" {
		if err != nil {
			t.Fatalf("query unexpectedly failed: %v", err)
		}
		return
	}
	if err == nil {
		t.Fatalf("query unexpectedly succeeded, wanted SQLSTATE %s", sqlState)
	}
	var pgErr *pgconn.PgError
	if !fmtSprintAs(err, &pgErr) {
		t.Fatalf("expected PostgreSQL error %s, got %T: %v", sqlState, err, err)
	}
	if pgErr.Code != sqlState {
		t.Fatalf("got SQLSTATE %s (%s), want %s", pgErr.Code, pgErr.Message, sqlState)
	}
}

func fmtSprintAs(err error, dst **pgconn.PgError) bool {
	var target *pgconn.PgError
	if !errors.As(err, &target) {
		return false
	}
	*dst = target
	return true
}

func projectTableExists(t *testing.T, db *sql.DB, table string) bool {
	t.Helper()
	var exists bool
	if err := db.QueryRowContext(context.Background(), `SELECT EXISTS (
		SELECT 1 FROM pg_tables WHERE schemaname = current_schema() AND tablename = $1
	)`, table).Scan(&exists); err != nil {
		t.Fatalf("check table %s: %v", table, err)
	}
	return exists
}

func mustSeedProjectUser(t *testing.T, db *sql.DB) string {
	t.Helper()
	var id string
	err := db.QueryRowContext(context.Background(), `
		INSERT INTO users (username, email, password, email_verified)
		VALUES ('projects-migration', 'projects-mig@test.invalid', 'x', true)
		ON CONFLICT (email) DO UPDATE SET username = EXCLUDED.username
		RETURNING id
	`).Scan(&id)
	if err != nil {
		t.Fatalf("seed user: %v", err)
	}
	return id
}
