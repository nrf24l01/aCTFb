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

// TestMigrationsReleaseMaterialization exercises migration 029: native
// template materializations of project releases and board/module bindings to
// an exact release (the keystone that lets a published project reach board
// tasks through the existing instance flow).
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsReleaseMaterialization -v
func TestMigrationsReleaseMaterialization(t *testing.T) {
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
	var projectID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(
		`INSERT INTO projects (owner_id, slug, name, kind, access_scope, repo_path)
		 VALUES ('%s','mat','Materialization','ENVIRONMENT','PRIVATE','p/mat.git') RETURNING id`, ownerID),
	).Scan(&projectID); err != nil {
		t.Fatalf("seed project: %v", err)
	}
	var releaseID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(
		`INSERT INTO project_releases (project_id, version, commit_sha, notes, lock_digest)
		 VALUES ('%s', 1, '%s', '', '{}') RETURNING id`,
		projectID, strings.Repeat("ab", 20))).Scan(&releaseID); err != nil {
		t.Fatalf("seed release: %v", err)
	}

	// Materialization: one native template version per (release, target kind).
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO project_release_materializations (release_id, kind, deployment_template_version_id, manifest_digest)
		 VALUES ('%s','CONTAINER',gen_random_uuid(),'sha256:%s')`, releaseID, strings.Repeat("00", 32)), pgerrcode.ForeignKeyViolation)

	// A deployment template + version to reference.
	var templateID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(
		`INSERT INTO deployment_templates (slug, name, created_by) VALUES ('mat-tpl','Mat','%s') RETURNING id`, ownerID),
	).Scan(&templateID); err != nil {
		t.Fatalf("seed template: %v", err)
	}
	var versionID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(
		`INSERT INTO deployment_template_versions (id, template_id, version, digest, manifest, files, published_by)
		 VALUES (gen_random_uuid(),'%s',1,'sha256:%s','{}','[]','%s') RETURNING id`,
		templateID, strings.Repeat("cd", 32), ownerID)).Scan(&versionID); err != nil {
		t.Fatalf("seed template version: %v", err)
	}

	var materializationID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(
		`INSERT INTO project_release_materializations (release_id, kind, deployment_template_version_id, manifest_digest)
		 VALUES ('%s','CONTAINER','%s','sha256:%s') RETURNING id`,
		releaseID, versionID, strings.Repeat("ef", 32))).Scan(&materializationID); err != nil {
		t.Fatalf("insert materialization: %v", err)
	}
	// One materialization per (release, kind).
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO project_release_materializations (release_id, kind, deployment_template_version_id, manifest_digest)
		 VALUES ('%s','CONTAINER','%s','sha256:%s')`, releaseID, versionID, strings.Repeat("99", 32)), pgerrcode.UniqueViolation)

	// Board binding to the exact release.
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ('%s','mat-board','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', '%s')
	`, boardID, ownerID)); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ('%s','%s','Tasks','TASKS',ARRAY['FLAG','INSTANCE']::text[],'%s')
	`, moduleID, boardID, ownerID)); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO project_release_bindings (release_id, board_id, module_id, bound_by, overrides)
		 VALUES ('%s','%s','%s','%s','{}')`, releaseID, boardID, moduleID, ownerID)); err != nil {
		t.Fatalf("insert release binding: %v", err)
	}
	// One binding per (release, module).
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO project_release_bindings (release_id, board_id, module_id, bound_by, overrides)
		 VALUES ('%s','%s','%s','%s','{}')`, releaseID, boardID, moduleID, ownerID), pgerrcode.UniqueViolation)

	// Down removes the tables; up restores.
	if err := goose.DownToContext(ctx, db, migrationDir, 28); err != nil {
		t.Fatalf("down to 28: %v", err)
	}
	for _, table := range []string{"project_release_materializations", "project_release_bindings"} {
		if projectTableExists(t, db, table) {
			t.Fatalf("%s still exists after down to 28", table)
		}
	}
	if err := goose.UpContext(ctx, db, migrationDir); err != nil {
		t.Fatalf("re-up: %v", err)
	}
	if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
		t.Fatalf("version after re-up = %d (%v), want %d", v, err, latestVersion)
	}
	_ = materializationID
}
