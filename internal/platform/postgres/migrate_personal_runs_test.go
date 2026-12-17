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

// TestMigrationsPersonalRuns proves migration 031: ad_runs gains the
// discriminated personal parent (exactly-one CHECK), legacy rows keep their
// NOT NULL assignment, and the guarded down refuses personal runs.
func TestMigrationsPersonalRuns(t *testing.T) {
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

	// Legacy run: keeps working with the assignment FK.
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'pr-leg','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, ownerID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Course','ATTACK_DEFENSE',ARRAY['EXPLOIT','PATCH']::text[],$3)
	`, moduleID, boardID, ownerID); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO integrations (category, type, name, base_url, settings, publication_policy, status, created_by)
		VALUES ('GIT','GITEA','pr-git','http://127.0.0.1:1','{}','{}','UNKNOWN',$1)
	`, ownerID); err != nil {
		t.Fatalf("seed integration: %v", err)
	}
	userID := uuid.New()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1,$2,$3,'x',true)
	`, userID, "pr-user", "pr-user@example.test"); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	var assignmentID string
	if err := db.QueryRowContext(ctx, `
		INSERT INTO ad_repository_assignments (module_id, subject_type, subject_id,
			source_integration_id, source_repository, source_branch,
			exploit_integration_id, exploit_repository, exploit_branch, created_by)
		VALUES ($1,'USER',$2,(SELECT id FROM integrations LIMIT 1),'pr/src','main',
			(SELECT id FROM integrations LIMIT 1),'pr/exp','main',$3) RETURNING id
	`, moduleID, userID, ownerID).Scan(&assignmentID); err != nil {
		t.Fatalf("seed assignment: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO ad_runs (module_id, repository_assignment_id, subject_type, subject_id,
			kind, commit_sha, status, requested_by, provider_delivery_id)
		VALUES ($1,$2,'USER',$3,'EXPLOIT',$4,'PASSED',$5,'legacy-delivery')
	`, moduleID, assignmentID, userID, strings.Repeat("ab", 20), ownerID); err != nil {
		t.Fatalf("legacy run: %v", err)
	}

	// Personal run: references the attempt; the legacy FK stays NULL.
	if _, err := db.ExecContext(ctx, `
		INSERT INTO ad_personal_assignments (module_id, user_id, repo_id, starter_revision, branch, head_sha, created_by)
		VALUES ($1,$2,'pr-personal','starter-v1','main',$3,$4)
	`, moduleID, userID, strings.Repeat("cd", 20), ownerID); err != nil {
		t.Fatalf("seed personal assignment: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO ad_run_attempts (assignment_id, idempotency_key, expected_commit_sha, attempt_no, trigger, created_by)
		VALUES ((SELECT id FROM ad_personal_assignments WHERE repo_id = 'pr-personal'),'pr-key-0000000001',
			$1, 1, 'manual', $2)
	`, strings.Repeat("cd", 20), ownerID); err != nil {
		t.Fatalf("seed attempt: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO ad_runs (module_id, personal_attempt_id, subject_type, subject_id,
			kind, commit_sha, status, requested_by, provider_delivery_id)
		VALUES ($1,(SELECT id FROM ad_run_attempts WHERE idempotency_key = 'pr-key-0000000001'),
			'USER',$2,'EXPLOIT',$3,'RUNNING',$4,'personal-attempt')
	`, moduleID, userID, strings.Repeat("cd", 20), ownerID); err != nil {
		t.Fatalf("personal run: %v", err)
	}

	// Exactly one parent: a run with both parents is refused.
	bothParents := fmt.Sprintf(`
		INSERT INTO ad_runs (module_id, repository_assignment_id, personal_attempt_id, subject_type, subject_id,
			kind, commit_sha, status, requested_by)
		VALUES ('%s','%s',(SELECT id FROM ad_run_attempts WHERE idempotency_key = 'pr-key-0000000001'),
			'USER','%s','EXPLOIT','%s','QUEUED','%s')
	`, moduleID, assignmentID, userID, strings.Repeat("ef", 20), ownerID)
	expectSQLStateProjects(t, db, bothParents, pgerrcode.CheckViolation)

	// The guarded down refuses while personal runs exist.
	if err := goose.DownToContext(ctx, db, migrationDir, 30); err == nil {
		t.Fatal("guarded down unexpectedly succeeded with personal runs")
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM ad_runs WHERE personal_attempt_id IS NOT NULL`); err != nil {
		t.Fatalf("clear personal runs: %v", err)
	}
	if err := goose.DownToContext(ctx, db, migrationDir, 30); err != nil {
		t.Fatalf("down to 30 after cleanup: %v", err)
	}
	if err := goose.UpContext(ctx, db, migrationDir); err != nil {
		t.Fatalf("re-up: %v", err)
	}
	if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
		t.Fatalf("version after re-up = %d (%v), want %d", v, err, latestVersion)
	}
}
