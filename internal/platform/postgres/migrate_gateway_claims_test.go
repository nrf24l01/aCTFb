package postgres

import (
	"context"
	"database/sql"
	"fmt"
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

// TestMigrationsGatewayClaims is the G1/N2 gate: collision domains are
// explicit. SNI claims are unique per (gateway, listener, name); NodePort
// claims are unique per cluster domain across integrations; wildcard and
// worker domains are scoped; concurrent claims serialize correctly.
//
// Run with:
//
//	ACTFB_TEST_POSTGRES_DSN='postgres://user:pass@127.0.0.1:55432/actfb?sslmode=disable' \
//	  go test ./internal/platform/postgres -run TestMigrationsGatewayClaims -v
func TestMigrationsGatewayClaims(t *testing.T) {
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

	var appGW, appGW2, wgGW string
	for _, candidate := range []struct {
		slug, kind string
		id         *string
	}{
		{"edge-eu", "application", &appGW},
		{"edge-eu-2", "application", &appGW2},
		{"wg-eu", "wireguard", &wgGW},
	} {
		if err := db.QueryRowContext(ctx, `
			INSERT INTO gateways (slug, kind, site, state, advertised_address, enrolled_by)
			VALUES ($1,$2,'eu','READY','gw.example.test',$3) RETURNING id
		`, candidate.slug, candidate.kind, ownerID).Scan(candidate.id); err != nil {
			t.Fatalf("seed gateway %s: %v", candidate.slug, err)
		}
	}

	var listenerID string
	if err := db.QueryRowContext(ctx, `
		INSERT INTO gateway_listeners (gateway_id, key, transport, bind_address, bind_port, advertised_address, certificate_ref)
		VALUES ($1,'primary','tcp','0.0.0.0',443,'edge-eu.example.test','task-wildcard')
		RETURNING id
	`, appGW).Scan(&listenerID); err != nil {
		t.Fatalf("seed listener: %v", err)
	}
	// Same listener key on another gateway is fine (per-gateway scope).
	if _, err := db.ExecContext(ctx, `
		INSERT INTO gateway_listeners (gateway_id, key, transport, bind_address, bind_port)
		VALUES ($1,'primary','tcp','0.0.0.0',443)
	`, appGW2); err != nil {
		t.Fatalf("second gateway same key: %v", err)
	}
	// Same transport+bind+port on the same gateway is a conflict.
	expectSQLStateProjects(t, db, fmt.Sprintf(`
		INSERT INTO gateway_listeners (gateway_id, key, transport, bind_address, bind_port)
		VALUES ('%s','secondary','tcp','0.0.0.0',443)
	`, appGW), pgerrcode.UniqueViolation)

	seedInstance := func(subject uuid.UUID) string {
		var boardID, moduleID string
		if err := db.QueryRowContext(ctx, `
			INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
			VALUES (gen_random_uuid(),'gc-'||gen_random_uuid()::text,'Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $1) RETURNING id
		`, ownerID).Scan(&boardID); err != nil {
			t.Fatalf("seed board: %v", err)
		}
		if err := db.QueryRowContext(ctx, `
			INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
			VALUES (gen_random_uuid(),$1,'Tasks','TASKS',ARRAY['FLAG']::text[],$2) RETURNING id
		`, boardID, ownerID).Scan(&moduleID); err != nil {
			t.Fatalf("seed module: %v", err)
		}
		var id string
		if err := db.QueryRowContext(ctx, `
			INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
			VALUES (gen_random_uuid(),$1,$2,'TASK',gen_random_uuid(),'USER',$3,'RUNNING',$4, NOW() + INTERVAL '1 hour') RETURNING id
		`, boardID, moduleID, subject, "gc-"+strings.Repeat("k", 28)).Scan(&id); err != nil {
			t.Fatalf("seed instance: %v", err)
		}
		return id
	}

	t.Run("N2 SNI claim uniqueness per listener domain", func(t *testing.T) {
		instA := seedInstance(uuid.New())
		primary := "73a74469-f235-4a46-8828-020ffcefe041.task.domain.com"
		secondary := "ssh-73a74469-f235-4a46-8828-020ffcefe041.task.domain.com"
		for i, sni := range []string{primary, secondary} {
			if _, err := db.ExecContext(ctx, fmt.Sprintf(`
				INSERT INTO gateway_route_claims (gateway_id, listener_key, sni, claim_type,
					collision_domain, canonical_resource, instance_id, node_key, endpoint_key, audience)
				VALUES ('%s','primary','%s','sni','edge-eu-tls','inst-%d','%s','app','ep-%d','participant-mtls')
			`, appGW, sni, i, instA, i)); err != nil {
				t.Fatalf("sni claim %d: %v", i, err)
			}
		}
		// Duplicate live SNI on the same listener refused.
		expectSQLStateProjects(t, db, fmt.Sprintf(`
			INSERT INTO gateway_route_claims (gateway_id, listener_key, sni, claim_type,
				collision_domain, canonical_resource, audience)
			VALUES ('%s','primary','%s','sni','edge-eu-tls','inst-dup','participant-mtls')
		`, appGW, primary), pgerrcode.UniqueViolation)
		// Same SNI on another gateway of the same site: also refused when the
		// site treats the DNS zone as one collision domain — enforced by the
		// canonical_resource uniqueness. The canonical resource is the zone +
		// name pair, so the same name on edge-eu-2 conflicts.
		expectSQLStateProjects(t, db, fmt.Sprintf(`
			INSERT INTO gateway_route_claims (gateway_id, listener_key, sni, claim_type,
				collision_domain, canonical_resource, audience)
			VALUES ('%s','primary','%s','sni','edge-eu-tls','inst-dup','participant-mtls')
		`, appGW2, primary), pgerrcode.UniqueViolation)
		// Withdrawal frees the name.
		if _, err := db.ExecContext(ctx, fmt.Sprintf(`
			UPDATE gateway_route_claims SET state = 'WITHDRAWN', released_at = NOW()
			WHERE gateway_id = '%s' AND sni = '%s'
		`, appGW, secondary)); err != nil {
			t.Fatalf("withdraw: %v", err)
		}
		if _, err := db.ExecContext(ctx, fmt.Sprintf(`
			INSERT INTO gateway_route_claims (gateway_id, listener_key, sni, claim_type,
				collision_domain, canonical_resource, audience)
			VALUES ('%s','primary','%s','sni','edge-eu-tls','inst-reuse','participant-mtls')
		`, appGW, secondary)); err != nil {
			t.Fatalf("reuse after withdrawal: %v", err)
		}
	})

	t.Run("N2 NodePort claims unique per cluster domain across integrations", func(t *testing.T) {
		claim := func(gatewayID string) error {
			_, err := db.ExecContext(ctx, fmt.Sprintf(`
				INSERT INTO gateway_transport_claims (gateway_id, collision_domain, claim_type, transport, bind_address, port)
				VALUES ('%s','cluster-school','nodeport','tcp','',31003)
			`, gatewayID))
			return err
		}
		if err := claim(appGW); err != nil {
			t.Fatalf("first nodeport claim: %v", err)
		}
		// Another integration (modeled as another gateway on the same cluster
		// domain) cannot take the same NodePort.
		expectSQLStateProjects(t, db, fmt.Sprintf(`
			INSERT INTO gateway_transport_claims (gateway_id, collision_domain, claim_type, transport, bind_address, port)
			VALUES ('%s','cluster-school','nodeport','tcp','',31003)
		`, appGW2), pgerrcode.UniqueViolation)
		// The same NodePort on another cluster domain is permissible (site-
		// scoped claim without a specific gateway).
		if _, err := db.ExecContext(ctx, `
			INSERT INTO gateway_transport_claims (collision_domain, claim_type, transport, bind_address, port)
			VALUES ('cluster-other','nodeport','tcp','',31003)
		`); err != nil {
			t.Fatalf("same port other domain: %v", err)
		}
	})

	t.Run("N2 worker socket domain keyed by namespace alias", func(t *testing.T) {
	if _, err := db.ExecContext(ctx, `
		INSERT INTO gateway_transport_claims (collision_domain, claim_type, transport, bind_address, port)
		VALUES ('worker-a-netns','worker_tcp','tcp','192.0.2.10',41000)
	`); err != nil {
		t.Fatalf("worker-a claim: %v", err)
	}
		expectSQLStateProjects(t, db, `
			INSERT INTO gateway_transport_claims (collision_domain, claim_type, transport, bind_address, port)
			VALUES ('worker-a-netns','worker_tcp','tcp','192.0.2.10',41000)
		`, pgerrcode.UniqueViolation)
		if _, err := db.ExecContext(ctx, `
			INSERT INTO gateway_transport_claims (collision_domain, claim_type, transport, bind_address, port)
			VALUES ('worker-b-netns','worker_tcp','tcp','192.0.2.10',41000)
		`); err != nil {
			t.Fatalf("worker-b same port: %v", err)
		}
	})

	t.Run("N2 concurrent SNI claims serialize on the unique index", func(t *testing.T) {
		var wg sync.WaitGroup
		base := "concurrent-%d-73a74469-f235-4a46-8828-020ffcefe041.task.domain.com"
		errs := make(chan error, 4)
		for i := 0; i < 4; i++ {
			wg.Add(1)
			go func(n int) {
				defer wg.Done()
				sni := fmt.Sprintf(base, n)
				if n == 3 {
					sni = fmt.Sprintf(base, 0) // deliberate duplicate
				}
				_, err := db.ExecContext(ctx, fmt.Sprintf(`
					INSERT INTO gateway_route_claims (gateway_id, listener_key, sni, claim_type,
						collision_domain, canonical_resource, audience)
					VALUES ('%s','primary','%s','sni','edge-eu-tls','inst-c%d','participant-mtls')
				`, appGW, sni, n))
				if err != nil {
					errs <- err
				}
			}(i)
		}
		wg.Wait()
		close(errs)
		dupCount := 0
		for err := range errs {
			if strings.Contains(err.Error(), pgerrcode.UniqueViolation) {
				dupCount++
				continue
			}
			t.Fatalf("concurrent claim: %v", err)
		}
		if dupCount != 1 {
			t.Fatalf("duplicate rejections = %d, want exactly 1", dupCount)
		}
	})

	t.Run("down 30 removes gateway tables and up restores", func(t *testing.T) {
		if err := goose.DownToContext(ctx, db, migrationDir, 30); err != nil {
			t.Fatalf("down to 30: %v", err)
		}
		for _, table := range []string{"gateways", "gateway_listeners", "gateway_route_claims", "gateway_transport_claims", "gateway_delivery_journal"} {
			if projectTableExists(t, db, table) {
				t.Fatalf("%s still exists after down to 30", table)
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
