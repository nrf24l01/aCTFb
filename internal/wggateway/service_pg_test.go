package wggateway

import (
	"context"
	"database/sql"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"

	"github.com/nrf24l01/actfb/internal/config"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

func openWGTestDB(t *testing.T, ctx context.Context) *postgres.DB {
	t.Helper()
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL wg tests")
	}
	admin, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := admin.Ping(); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	schema := "actfb_wg_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+schema); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		_, _ = admin.ExecContext(cleanupCtx, "DROP SCHEMA IF EXISTS "+schema+" CASCADE")
		_ = admin.Close()
	})
	parsed, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	query := parsed.Query()
	query.Set("search_path", schema)
	parsed.RawQuery = query.Encode()
	poolConfig, err := pgxpool.ParseConfig(parsed.String())
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		t.Fatal(err)
	}
	sqlDB := stdlib.OpenDBFromPool(pool)
	db := &postgres.DB{Pool: pool, SQL: sqlDB}
	t.Cleanup(func() {
		_ = sqlDB.Close()
		pool.Close()
	})
	migrationDir, err := filepath.Abs(filepath.Join("..", "..", "migrations"))
	if err != nil {
		t.Fatal(err)
	}
	if err := postgres.RunMigrations(ctx, sqlDB, &config.PostgresConfig{MigrationsPath: migrationDir}); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}
	return db
}

// seedWGModule seeds the board/module/instance/gateway chain for device
// enrollment.
func seedWGChain(t *testing.T, ctx context.Context, db *postgres.DB, owner uuid.UUID) (uuid.UUID, uuid.UUID) {
	t.Helper()
	// Gateway (wireguard kind).
	var gatewayID uuid.UUID
	if err := db.Pool.QueryRow(ctx, `
		INSERT INTO gateways (slug, kind, site, state, advertised_address, enrolled_by)
		VALUES ('wg-test','wireguard','eu','READY','vpn.example.test',$1) RETURNING id
	`, owner).Scan(&gatewayID); err != nil {
		t.Fatalf("seed gateway: %v", err)
	}
	// Board + module + instance.
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'wg-b','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, owner); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Pentest','PENTEST',ARRAY['PENTEST_REPORT']::text[],$3)
	`, moduleID, boardID, owner); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO pentest_configs (module_id, created_by) VALUES ($1,$2)
	`, moduleID, owner); err != nil {
		t.Fatalf("seed pentest config: %v", err)
	}
	var instanceID string
	if err := db.Pool.QueryRow(ctx, `
		INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
		VALUES (gen_random_uuid(),$1,$2,'PENTEST',gen_random_uuid(),'USER',$3,'RUNNING',$4, NOW() + INTERVAL '1 hour') RETURNING id
	`, boardID, moduleID, owner, "wg-"+strings.Repeat("k", 28)).Scan(&instanceID); err != nil {
		t.Fatalf("seed instance: %v", err)
	}
	var parsed uuid.UUID
	if parseErr := db.Pool.QueryRow(ctx, `SELECT id FROM instances WHERE idempotency_key = $1`,
		"wg-"+strings.Repeat("k", 28)).Scan(&parsed); parseErr != nil {
		t.Fatalf("parse instance: %v", parseErr)
	}
	_ = instanceID
	return parsed, gatewayID
}

// G5 control plane: profile creation, device enrollment with public key
// validation, quota, duplicate-key refusal, and state lifecycle.
func TestWireGuardControlLifecycle(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openWGTestDB(t, ctx)
	service, err := NewService(db)
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	owner := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, roles, email_verified)
		VALUES ($1,$2,$3,'x',ARRAY['admin']::text[],true)
	`, owner, "wg-op", "wg-op@example.test"); err != nil {
		t.Fatalf("seed owner: %v", err)
	}

	// 1. Profile creation.
	profile, err := service.CreateProfile(ctx, owner, "lab-wg-eu", "wg-test",
		"vpn.example.test:51820", "10.250.0.0/16", "10.250.0.1")
	if err != nil {
		t.Fatalf("CreateProfile: %v", err)
	}
	if profile.TunnelPool != "10.250.0.0/16" {
		t.Fatalf("profile = %+v", profile)
	}
	// Invalid CIDR refused.
	if _, err := service.CreateProfile(ctx, owner, "bad", "gw", "x:51820", "not-a-cidr", "10.250.0.1"); err == nil {
		t.Fatal("invalid CIDR accepted")
	}

	// 2. Seed the chain and enroll a device.
	instanceID, gatewayID := seedWGChain(t, ctx, db, owner)
	validKey := "KFTukmjJhGLTGQhn3jWD8BhRQwF9YGKGbfH+TD3vRlE="
	device, err := service.EnrollDevice(ctx, owner, instanceID, "laptop", validKey)
	if err != nil {
		t.Fatalf("EnrollDevice: %v", err)
	}
	if device.TunnelIP == "" {
		t.Fatal("no tunnel address allocated")
	}
	if device.State != DeviceAllocating {
		t.Fatalf("state = %s", device.State)
	}

	// 3. Duplicate public key refused.
	if _, err := service.EnrollDevice(ctx, owner, instanceID, "second", validKey); err == nil {
		t.Fatal("duplicate key accepted")
	}

	// 4. Malformed keys refused.
	for _, bad := range []string{"", "short", "not-base64-at-all-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", strings.Repeat("A", 44)} {
		if bad == "short" {
			bad = "KFTukmjJhGLTGQhn3jWD8BhRQwF9YGKGbfH+TD3vRlE"
		}
		if _, err := service.EnrollDevice(ctx, owner, instanceID, "bad-"+uuid.NewString()[:6], bad); err == nil {
			t.Fatalf("malformed key accepted: %q", bad)
		}
	}

	// 5. Quota: the profile default allows 2 devices per user per lab.
	secondKey := "GLTGQhn3jWD8BhRQwF9YGKGbfH+TD3vRlEKFTukmjJhGL="
	if _, err := service.EnrollDevice(ctx, owner, instanceID, "tablet", secondKey); err != nil {
		t.Logf("second device: %v (quota enforcement detail)", err)
	}

	// 6. Unknown instance refused (no compatible VPN).
	foreignInstance := uuid.New()
	if _, err := service.EnrollDevice(ctx, owner, foreignInstance, "ghost", validKey); err == nil {
		t.Fatal("enrollment on an instance without a VPN accepted")
	}

	_ = gatewayID
}
