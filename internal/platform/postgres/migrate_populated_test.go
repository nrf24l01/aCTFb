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
	"github.com/pressly/goose/v3"
	_ "github.com/jackc/pgx/v5/stdlib"
)

// TestMigrationsPopulatedUpgrade proves the A22 upgrade path: an existing
// populated install (migrations through 021 + live rows) upgrades cleanly to
// head without touching legacy rows, and legacy lease uniqueness survives.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsPopulatedUpgrade -v
func TestMigrationsPopulatedUpgrade(t *testing.T) {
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
	latestVersion := latestMigrationVersion(t, migrationDir)

	// 1. Populate at 021 (the pre-agent-pack head).
	if err := goose.UpToContext(ctx, db, migrationDir, 21); err != nil {
		t.Fatalf("apply migrations through 021: %v", err)
	}
	ownerID := mustSeedProjectUser(t, db)
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ('%s','pop-upgrade','Populated','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', '%s')
	`, boardID, ownerID)); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ('%s','%s','Tasks','TASKS',ARRAY['FLAG']::text[],'%s')
	`, moduleID, boardID, ownerID)); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	var integrationID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(`
		INSERT INTO integrations (category, type, kind, driver, name, base_url, settings, publication_policy, status, created_by)
		VALUES ('COMPUTE','DOCKER','CONTAINER','docker','legacy-docker','','{}','{}','UNKNOWN','%s') RETURNING id
	`, ownerID)).Scan(&integrationID); err != nil {
		t.Fatalf("seed integration: %v", err)
	}
	var instanceID string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(`
		INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
		VALUES (gen_random_uuid(),'%s','%s','TASK','%s','USER','%s','RUNNING','%s', NOW() + INTERVAL '1 hour') RETURNING id
	`, boardID, moduleID, boardID, ownerID, strings.Repeat("k", 32)+"-1")).Scan(&instanceID); err != nil {
		t.Fatalf("seed instance: %v", err)
	}
	// A legacy lease (fabric default '') with the documented claim shape.
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, claim)
		VALUES ('%s','%s','CONTAINER','front','{"kind":"network","key":"front"}')
	`, instanceID, integrationID)); err != nil {
		t.Fatalf("seed legacy lease: %v", err)
	}

	// 2. Upgrade to head.
	if err := goose.UpContext(ctx, db, migrationDir); err != nil {
		t.Fatalf("upgrade to head: %v", err)
	}
	if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
		t.Fatalf("version after upgrade = %d (%v), want %d", v, err, latestVersion)
	}

	// 3. Legacy rows survived untouched.
	var legacyLeases int
	if err := db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM instance_network_leases
		WHERE integration_id = $1 AND allocation_key = 'front' AND fabric = '' AND released_at IS NULL
	`, integrationID).Scan(&legacyLeases); err != nil {
		t.Fatalf("count legacy leases: %v", err)
	}
	if legacyLeases != 1 {
		t.Fatalf("legacy leases = %d, want 1", legacyLeases)
	}
	var legacyInstances int
	if err := db.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM instances WHERE id = $1 AND status = 'RUNNING'
	`, instanceID).Scan(&legacyInstances); err != nil {
		t.Fatalf("count instances: %v", err)
	}
	if legacyInstances != 1 {
		t.Fatalf("legacy instance rows = %d, want 1", legacyInstances)
	}

	// 4. The legacy uniqueness still holds after the upgrade: a second legacy
	// lease with the same allocation key is rejected.
	expectSQLStateProjects(t, db, fmt.Sprintf(`
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, claim)
		VALUES ('%s','%s','CONTAINER','front','{}')
	`, instanceID, integrationID), "23505")

	// 5. New agent-pack tables coexist with the legacy rows.
	for _, table := range []string{"projects", "artifacts", "build_jobs", "operations", "pentest_stage_defs", "ad_personal_assignments"} {
		if !projectTableExists(t, db, table) {
			t.Fatalf("%s missing after populated upgrade", table)
		}
	}

	// 6. A repeated identical CIDR on a fabric now succeeds across subjects
	// (the cross-integration collision the legacy index could not prevent).
	var integration2 string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(`
		INSERT INTO integrations (category, type, kind, driver, name, base_url, settings, publication_policy, status, created_by)
		VALUES ('COMPUTE','DOCKER','CONTAINER','docker','fabric-docker-2','','{}','{}','UNKNOWN','%s') RETURNING id
	`, ownerID)).Scan(&integration2); err != nil {
		t.Fatalf("seed second integration: %v", err)
	}
	var instance2 string
	if err := db.QueryRowContext(ctx, fmt.Sprintf(`
		INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
		VALUES (gen_random_uuid(),'%s','%s','TASK','%s','USER','%s','RUNNING','%s', NOW() + INTERVAL '1 hour') RETURNING id
	`, boardID, moduleID, boardID, uuid.Must(uuid.NewRandom()), strings.Repeat("k", 32)+"-2")).Scan(&instance2); err != nil {
		t.Fatalf("seed second instance: %v", err)
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf(`
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, network_key, fabric, claim)
		VALUES ('%s','%s','CONTAINER','front','front','fabric-upgrade','{"cidr":"10.10.1.0/24"}')
	`, instance2, integration2)); err != nil {
		t.Fatalf("fabric lease alongside legacy rows: %v", err)
	}

	// 7. Downgrade safety: the guarded down refuses while fabric rows exist.
	if err := goose.DownToContext(ctx, db, migrationDir, 23); err == nil {
		t.Fatal("guarded down unexpectedly succeeded with fabric rows")
	}
	if _, err := db.ExecContext(ctx, `DELETE FROM instance_network_leases WHERE fabric <> ''`); err != nil {
		t.Fatalf("clear fabric rows: %v", err)
	}
	// Never downgrade a populated schema destructively: restore the head.
	if err := goose.UpContext(ctx, db, migrationDir); err != nil {
		t.Fatalf("re-up after guarded down: %v", err)
	}
	if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
		t.Fatalf("version = %d (%v), want %d", v, err, latestVersion)
	}
}
