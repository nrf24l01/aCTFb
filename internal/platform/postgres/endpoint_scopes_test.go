package postgres

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgerrcode"
	"github.com/pressly/goose/v3"
	_ "github.com/jackc/pgx/v5/stdlib"
)

// TestEndpointAllocationScopes is the G1/N1 regression suite: the private
// pending-port collision must be gone, and public allocation must still be
// globally unique within its collision domain.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestEndpointAllocationScopes -v
func TestEndpointAllocationScopes(t *testing.T) {
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run the real PostgreSQL migration test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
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
	db.SetMaxOpenConns(8)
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
	boardID, moduleID, taskID := uuid.New(), uuid.New(), uuid.New()
	if _, err := db.ExecContext(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'alloc-b','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, ownerID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks','TASKS',ARRAY['FLAG']::text[],$3)
	`, moduleID, boardID, ownerID); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO tasks (id, board_id, module_id, title, category, type, points, submission_mode, submission_checker, instance_enabled, created_by)
		VALUES ($1,$2,$3,'Task','cat','FLAG',100,'TEXT','AUTOMATIC',TRUE,$4)
	`, taskID, boardID, moduleID, ownerID); err != nil {
		t.Fatalf("seed task: %v", err)
	}

	seedInstance := func(subject uuid.UUID, key string) string {
		var id string
		if err := db.QueryRowContext(ctx, `
			INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
			VALUES (gen_random_uuid(),$1,$2,'TASK',$1,'USER',$3,'RUNNING',$4, NOW() + INTERVAL '1 hour') RETURNING id
		`, boardID, moduleID, subject, key).Scan(&id); err != nil {
			t.Fatalf("seed instance: %v", err)
		}
		return id
	}

	// insertEndpoint mirrors the store's allocateEndpoint contract for one row.
	insertEndpoint := func(instanceID, nodeKey, key, typ, host string, port int, exposure string) error {
		_, err := db.ExecContext(ctx, `
			INSERT INTO instance_endpoints (instance_id, node_key, key, type, host, port, exposure)
			VALUES ($1,$2,$3,$4,$5,$6,$7)
		`, instanceID, nodeKey, key, typ, host, port, exposure)
		return err
	}

	// Distinct subjects so the instances don't collide on the live-owner index.
	subjectA, subjectB, subjectC := uuid.New(), uuid.New(), uuid.New()
	instA := seedInstance(subjectA, strings.Repeat("a", 20))
	instB := seedInstance(subjectB, strings.Repeat("b", 20))
	instC := seedInstance(subjectC, strings.Repeat("c", 20))

	t.Run("N1 two private pending services on the same target port in one instance", func(t *testing.T) {
		// Both are PRIVATE pending rows with service target port 5432. The old
		// broad unique index treated ('pending',5432) as a live port claim and
		// rejected the second row.
		if err := insertEndpoint(instA, "app", "db-a", "tcp", "pending", 5432, "PRIVATE"); err != nil {
			t.Fatalf("first private pending 5432 refused: %v", err)
		}
		if err := insertEndpoint(instA, "db", "db-b", "tcp", "pending", 5432, "PRIVATE"); err != nil {
			t.Fatalf("second private pending 5432 refused: %v", err)
		}
	})

	t.Run("N1 third private pending 5432 in another instance also succeeds", func(t *testing.T) {
		if err := insertEndpoint(instB, "app", "db-a", "tcp", "pending", 5432, "PRIVATE"); err != nil {
			t.Fatalf("cross-instance private pending 5432 refused: %v", err)
		}
	})

	t.Run("N1 private endpoint count and zero public leases consumed", func(t *testing.T) {
		var privateCount, publicCount int
		if err := db.QueryRowContext(ctx, `
			SELECT
				COUNT(*) FILTER (WHERE exposure = 'PRIVATE'),
				COUNT(*) FILTER (WHERE exposure = 'PUBLIC')
			FROM instance_endpoints
			WHERE instance_id IN ($1,$2,$3)
		`, instA, instB, instC).Scan(&privateCount, &publicCount); err != nil {
			t.Fatalf("count: %v", err)
		}
		if privateCount != 3 {
			t.Fatalf("private rows = %d, want 3", privateCount)
		}
		if publicCount != 0 {
			t.Fatalf("public leases consumed = %d, want 0", publicCount)
		}
	})

	t.Run("N1 public allocation remains globally unique in its domain", func(t *testing.T) {
		// The same host/port for PUBLIC rows must still be exclusive across
		// instances (the publication collision domain).
		if err := insertEndpoint(instA, "app", "web-a", "tcp", "192.0.2.10", 41000, "PUBLIC"); err != nil {
			t.Fatalf("first public: %v", err)
		}
		expectSQLStateProjects(t, db, `
			INSERT INTO instance_endpoints (instance_id, node_key, key, type, host, port, exposure)
			VALUES ('`+instB+`','app','web-b','tcp','192.0.2.10',41000,'PUBLIC')
		`, pgerrcode.UniqueViolation)
		// A different port on the same host is fine.
		if err := insertEndpoint(instB, "app", "web-b", "tcp", "192.0.2.10", 41001, "PUBLIC"); err != nil {
			t.Fatalf("second public on distinct port: %v", err)
		}
	})

	t.Run("N1 same port different host public rows coexist", func(t *testing.T) {
		if err := insertEndpoint(instC, "app", "web-c", "tcp", "192.0.2.11", 41000, "PUBLIC"); err != nil {
			t.Fatalf("same port different host: %v", err)
		}
	})

	t.Run("N1 release frees the public claim for reuse", func(t *testing.T) {
		if _, err := db.ExecContext(ctx, `
			UPDATE instance_endpoints SET released_at = NOW()
			WHERE instance_id = $1 AND key = 'web-a'
		`, instA); err != nil {
			t.Fatalf("release: %v", err)
		}
		if err := insertEndpoint(instC, "app", "web-a2", "tcp", "192.0.2.10", 41000, "PUBLIC"); err != nil {
			t.Fatalf("reuse after release: %v", err)
		}
	})

	t.Run("N1 concurrent private inserts with identical coordinates all succeed", func(t *testing.T) {
		// Three concurrent starts each allocate two private pending endpoints
		// on the same target port. All six rows must land.
		var wg sync.WaitGroup
		errs := make(chan error, 6)
		for i := 0; i < 3; i++ {
			subject := uuid.New()
			var inst string
			if err := db.QueryRowContext(ctx, `
				INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
				VALUES (gen_random_uuid(),$1,$2,'TASK',$1,'USER',$3,'RUNNING',$4, NOW() + INTERVAL '1 hour') RETURNING id
			`, boardID, moduleID, subject, "conc-"+strings.Repeat(string(rune('a'+i)), 28)).Scan(&inst); err != nil {
				t.Fatalf("seed concurrent instance: %v", err)
			}
			for _, node := range []string{"app", "db"} {
				wg.Add(1)
				go func(inst, node string) {
					defer wg.Done()
					_, err := db.ExecContext(ctx, `
						INSERT INTO instance_endpoints (instance_id, node_key, key, type, host, port, exposure)
						VALUES ($1,$2,$3,'tcp','pending',5432,'PRIVATE')
					`, inst, node, node+"-svc")
					if err != nil {
						errs <- err
					}
				}(inst, node)
			}
		}
		wg.Wait()
		close(errs)
		for err := range errs {
			t.Fatalf("concurrent private insert: %v", err)
		}
	})

	t.Run("migration immutability of historical head", func(t *testing.T) {
		if err := goose.UpContext(ctx, db, migrationDir); err != nil {
			t.Fatalf("re-up no-op: %v", err)
		}
		if v, err := goose.GetDBVersionContext(ctx, db); err != nil || v != latestVersion {
			t.Fatalf("version = %d (%v), want %d", v, err, latestVersion)
		}
	})
}
