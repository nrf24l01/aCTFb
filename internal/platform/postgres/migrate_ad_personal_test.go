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

// TestMigrationsADPersonal exercises the agent-pack personal A+D assignment
// tables from migration 026: one private repository per (module, user),
// versioned run attempts with request-key uniqueness and regrade batches.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsADPersonal -v
func TestMigrationsADPersonal(t *testing.T) {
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
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'ad-personal','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, ownerID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Course','ATTACK_DEFENSE',ARRAY['EXPLOIT','PATCH']::text[],$3)
	`, moduleID, boardID, ownerID); err != nil {
		t.Fatalf("seed module: %v", err)
	}

	// One personal assignment per (module, user); a personal assignment never
	// references an external integration.
	userA := uuid.New()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1, $2, $3, 'x', true)
	`, userA, "adpersonal-"+userA.String()[:8], "adpersonal-"+userA.String()[:8]+"@example.test"); err != nil {
		t.Fatalf("seed assignment user: %v", err)
	}
	var assignmentID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(
		`INSERT INTO ad_personal_assignments (module_id, user_id, repo_id, starter_revision, branch, head_sha, created_by)
		 VALUES ('%s','%s','repo-%s','starter-v1','main','%s','%s') RETURNING id`,
		moduleID, userA, uuid.NewString()[:8], strings.Repeat("aa", 20), ownerID)).Scan(&assignmentID); err != nil {
		t.Fatalf("insert personal assignment: %v", err)
	}
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO ad_personal_assignments (module_id, user_id, repo_id, starter_revision, branch, head_sha, created_by)
		 VALUES ('%s','%s','repo-x','starter-v1','main','%s','%s')`, moduleID, userA, strings.Repeat("bb", 20), ownerID),
		pgerrcode.UniqueViolation)

	// Branch policy: main only in the first slice of the contract.
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO ad_personal_assignments (module_id, user_id, repo_id, starter_revision, branch, head_sha, created_by)
		 VALUES ('%s','%s','repo-y','starter-v1','release/1','%s','%s')`, moduleID, uuid.New(), strings.Repeat("cc", 20), ownerID),
		pgerrcode.CheckViolation)

	// Versioned attempts: request-key uniqueness per assignment; the expected
	// commit is pinned at dispatch.
	sha := strings.Repeat("ab", 20)
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO ad_run_attempts (assignment_id, idempotency_key, expected_commit_sha, attempt_no, trigger, created_by)
		 VALUES ('%s','key-000000000000001','%s',1,'manual','%s')`, assignmentID, sha, ownerID)); err != nil {
		t.Fatalf("insert attempt: %v", err)
	}
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO ad_run_attempts (assignment_id, idempotency_key, expected_commit_sha, attempt_no, trigger, created_by)
		 VALUES ('%s','key-000000000000001','%s',2,'manual','%s')`, assignmentID, sha, ownerID),
		pgerrcode.UniqueViolation)
	// A fresh key on the same SHA is a deliberate rerun: allowed.
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO ad_run_attempts (assignment_id, idempotency_key, expected_commit_sha, attempt_no, trigger, created_by)
		 VALUES ('%s','key-000000000000002','%s',2,'manual','%s')`, assignmentID, sha, ownerID)); err != nil {
		t.Fatalf("insert rerun attempt: %v", err)
	}

	// Regrade batches: dry-run → applied → reversible, with a reason.
	if _, err := db.ExecContext(ctx, fmt.Sprintf(
		`INSERT INTO ad_regrade_batches (module_id, created_by, status, reason)
		 VALUES ('%s','%s','PREVIEW','corrected suite')`, moduleID, ownerID)); err != nil {
		t.Fatalf("insert regrade batch: %v", err)
	}
	expectSQLStateProjects(t, db, fmt.Sprintf(
		`INSERT INTO ad_regrade_batches (module_id, created_by, status, reason)
		 VALUES ('%s','%s','THINKING','')`, moduleID, ownerID),
		pgerrcode.CheckViolation)

	// Down removes the tables; up restores.
	if err := goose.DownToContext(ctx, db, migrationDir, 25); err != nil {
		t.Fatalf("down to 25: %v", err)
	}
	for _, table := range []string{"ad_personal_assignments", "ad_run_attempts", "ad_regrade_batches"} {
		if projectTableExists(t, db, table) {
			t.Fatalf("%s still exists after down to 25", table)
		}
	}
	if err := goose.UpContext(ctx, db, migrationDir); err != nil {
		t.Fatalf("re-up: %v", err)
	}
	if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
		t.Fatalf("version after re-up = %d (%v), want %d", v, err, latestVersion)
	}
}
