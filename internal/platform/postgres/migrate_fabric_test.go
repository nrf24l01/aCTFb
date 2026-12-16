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
	"github.com/jackc/pgerrcode"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/pressly/goose/v3"
	_ "github.com/jackc/pgx/v5/stdlib"
)

// TestMigrationsNetworkFabric exercises the agent-pack per-fabric network
// lease allocation added in migration 024.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsNetworkFabric -v
func TestMigrationsNetworkFabric(t *testing.T) {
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

	// Minimal integration + instance rows for lease inserts.
	var integrationID string
	if err := db.QueryRowContext(ctx, `
		INSERT INTO integrations (category, type, kind, driver, name, base_url, settings, publication_policy, status, created_by)
		VALUES ('COMPUTE','DOCKER','CONTAINER','docker','fabric-test','','{}','{}','UNKNOWN',$1) RETURNING id
	`, ownerID).Scan(&integrationID); err != nil {
		t.Fatalf("seed integration: %v", err)
	}

	boardID := uuid.New()
	moduleID := uuid.New()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'fabric-b','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, ownerID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks','TASKS',ARRAY['FLAG']::text[],$3)
	`, moduleID, boardID, ownerID); err != nil {
		t.Fatalf("seed module: %v", err)
	}

	subjectCounter := 0
	seedInstance := func() string {
		subjectCounter++
		subject := uuid.NewSHA1(uuid.NameSpaceOID, []byte{byte(subjectCounter)})
		var id string
		if err := db.QueryRowContext(ctx, `
			INSERT INTO instances (board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key)
			VALUES ($1,$2,'TASK',$3,'USER',$4,'PROVISIONING',$5) RETURNING id
		`, boardID, moduleID, boardID, subject, "idem-"+uuid.NewString()).Scan(&id); err != nil {
			t.Fatalf("seed instance: %v", err)
		}
		return id
	}

	// Same allocation key on the same integration but different fabrics: both
	// live simultaneously (the repeated-CIDR requirement across subjects).
	instA := seedInstance()
	instB := seedInstance()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, network_key, fabric, claim)
		VALUES ($1,$2,'CONTAINER','front','front','fabric-lab','{"cidr":"10.10.1.0/24"}')
	`, instA, integrationID); err != nil {
		t.Fatalf("insert lease A: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, network_key, fabric, claim)
		VALUES ($1,$2,'CONTAINER','front','front','fabric-lab-2','{"cidr":"10.10.1.0/24"}')
	`, instB, integrationID); err != nil {
		t.Fatalf("insert lease B (different fabric): %v", err)
	}

	// Same fabric + same network + same allocation key collides.
	instC := seedInstance()
	expectSQLStateProjects(t, db, `
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, network_key, fabric, claim)
		VALUES ('`+instC+`','`+integrationID+`','CONTAINER','front','front','fabric-lab','{}')
	`, pgerrcode.UniqueViolation)

	// Legacy rows (default fabric '') keep the old uniqueness semantics among
	// themselves: the legacy partial unique (integration_id, allocation_key)
	// applies only to fabric = '' rows.
	instD := seedInstance()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, claim)
		VALUES ('`+instD+`','`+integrationID+`','CONTAINER','front','{}')
	`); err != nil {
		t.Fatalf("insert legacy lease: %v", err)
	}
	instE := seedInstance()
	expectSQLStateProjects(t, db, `
		INSERT INTO instance_network_leases (instance_id, integration_id, kind, allocation_key, claim)
		VALUES ('`+instE+`','`+integrationID+`','CONTAINER','front','{}')
	`, pgerrcode.UniqueViolation)

	t.Run("down 23 refuses with fabric rows, succeeds after cleanup", func(t *testing.T) {
		// The guarded down must refuse while fabric rows exist.
		if err := goose.DownToContext(ctx, db, migrationDir, 23); err == nil {
			t.Fatal("guarded down unexpectedly succeeded with fabric rows present")
		}
		// Remove the fabric-scoped rows; legacy rows allow the reversal.
		if _, err := db.ExecContext(ctx, `DELETE FROM instance_network_leases WHERE fabric <> ''`); err != nil {
			t.Fatalf("clear fabric rows: %v", err)
		}
		if err := goose.DownToContext(ctx, db, migrationDir, 23); err != nil {
			t.Fatalf("down to 23 after cleanup: %v", err)
		}
		columnExists := func(column string) bool {
			var exists bool
			_ = db.QueryRowContext(ctx, `SELECT EXISTS (
				SELECT 1 FROM information_schema.columns
				WHERE table_schema = current_schema() AND table_name='instance_network_leases' AND column_name=$1
			)`, column).Scan(&exists)
			return exists
		}
		if columnExists("fabric") || columnExists("network_key") {
			t.Fatal("fabric columns still present after down to 23")
		}
		if err := goose.UpContext(ctx, db, migrationDir); err != nil {
			t.Fatalf("re-up: %v", err)
		}
		if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
			t.Fatalf("version after re-up = %d (%v), want %d", v, err, latestVersion)
		}
	})

	var _ = pgconn.PgError{}
}
