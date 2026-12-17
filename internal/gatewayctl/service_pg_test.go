package gatewayctl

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

func openGatewayTestDB(t *testing.T, ctx context.Context) *postgres.DB {
	t.Helper()
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL gateway tests")
	}
	admin, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := admin.Ping(); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	schema := "actfb_gw_" + strings.ReplaceAll(uuid.NewString(), "-", "")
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

func gatewayOperator(t *testing.T, ctx context.Context, db *postgres.DB) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, roles, email_verified)
		VALUES ($1,$2,$3,'x',ARRAY['admin']::text[],true)
	`, id, "gw-op-"+uuid.NewString()[:8], "gw-op-"+uuid.NewString()[:8]+"@example.test"); err != nil {
		t.Fatal(err)
	}
	return id
}

// G2: registration, single-use enrollment, snapshot with routes, applied ACK
// with revision window, and replay/failure semantics.
func TestGatewayControlLifecycle(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openGatewayTestDB(t, ctx)
	service, err := NewService(db)
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	operator := gatewayOperator(t, ctx, db)

	// 1. Create.
	gw, err := service.CreateGateway(ctx, operator, "edge-eu", string(KindApplication), "eu", "edge-eu.example.test")
	if err != nil {
		t.Fatalf("CreateGateway: %v", err)
	}
	if gw.State != StateRegistering || gw.OwnerEpoch != 1 {
		t.Fatalf("gateway = %+v", gw)
	}
	// Slug collision refused.
	if _, err := service.CreateGateway(ctx, operator, "edge-eu", string(KindApplication), "eu", ""); err == nil {
		t.Fatal("duplicate slug accepted")
	}

	// 2. Enroll: single-use token consumed atomically.
	enrollment, err := service.IssueEnrollment(ctx, operator, gw.ID)
	if err != nil {
		t.Fatalf("IssueEnrollment: %v", err)
	}
	if enrollment.Token == "" {
		t.Fatal("token missing from issue response")
	}
	var verifierCount int
	if err := db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM gateway_enrollments WHERE verifier = $1`,
		sha256Hex(enrollment.Token)).Scan(&verifierCount); err != nil {
		t.Fatal(err)
	}
	if verifierCount != 1 {
		t.Fatalf("verifier rows = %d", verifierCount)
	}

	enrolled, err := service.Enroll(ctx, enrollment.Token, "-----BEGIN PUBLIC KEY-----\ntest\n-----END PUBLIC KEY-----")
	if err != nil {
		t.Fatalf("Enroll: %v", err)
	}
	if enrolled.State != StateSyncing || enrolled.CredentialRevision != 1 {
		t.Fatalf("enrolled = %+v", enrolled)
	}
	if enrolled.IdentityFingerprint == "" {
		t.Fatal("identity fingerprint not recorded")
	}
	// Second use of the same token fails.
	if _, err := service.Enroll(ctx, enrollment.Token, "-----BEGIN PUBLIC KEY-----\ntest2\n"); err == nil {
		t.Fatal("enrollment token reused")
	}

	// 3. Authenticate by fingerprint.
	authenticated, err := service.AuthenticateIdentity(ctx, enrolled.IdentityFingerprint)
	if err != nil {
		t.Fatalf("AuthenticateIdentity: %v", err)
	}
	if authenticated.ID != gw.ID {
		t.Fatal("wrong gateway authenticated")
	}
	// Unknown fingerprint refused.
	if _, err := service.AuthenticateIdentity(ctx, "deadbeef"); err == nil {
		t.Fatal("unknown fingerprint accepted")
	}

	// 4. Add a listener + route claim, bump desired, load snapshot.
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO gateway_listeners (gateway_id, key, transport, bind_address, bind_port, certificate_ref)
		VALUES ($1,'primary','tcp','0.0.0.0',443,'task-wildcard')
	`, gw.ID); err != nil {
		t.Fatalf("seed listener: %v", err)
	}
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'gw-snap','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, operator); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks','TASKS',ARRAY['FLAG']::text[],$3)
	`, moduleID, boardID, operator); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	var instanceID uuid.UUID
	if err := db.Pool.QueryRow(ctx, `
		INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
		VALUES (gen_random_uuid(),$1,$2,'TASK',gen_random_uuid(),'USER',$3,'RUNNING',$4, NOW() + INTERVAL '1 hour') RETURNING id
	`, boardID, moduleID, operator, "gw-snap-"+strings.Repeat("k", 28)).Scan(&instanceID); err != nil {
		t.Fatalf("seed instance: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO gateway_route_claims (gateway_id, listener_key, sni, claim_type,
			collision_domain, canonical_resource, instance_id, node_key, endpoint_key, audience, generation)
		VALUES ($1,'primary','ssh-73a74469-f235-4a46-8828-020ffcefe041.task.domain.com','sni',
			'edge-eu-tls','inst-1',$2,'app','shell','participant-mtls',2)
	`, gw.ID, instanceID); err != nil {
		t.Fatalf("seed route claim: %v", err)
	}

	if _, err := service.BumpDesiredRevision(ctx, gw.ID); err != nil {
		t.Fatalf("BumpDesiredRevision: %v", err)
	}
	authed, err := service.AuthenticateIdentity(ctx, enrolled.IdentityFingerprint)
	if err != nil {
		t.Fatalf("re-auth: %v", err)
	}
	snapshot, err := service.LoadSnapshot(ctx, authed)
	if err != nil {
		t.Fatalf("LoadSnapshot: %v", err)
	}
	if len(snapshot.Listeners) != 1 || snapshot.Listeners[0].BindPort != 443 {
		t.Fatalf("listeners = %+v", snapshot.Listeners)
	}
	if len(snapshot.Routes) != 1 || snapshot.Routes[0].SNI == "" || snapshot.Routes[0].Generation != 2 {
		t.Fatalf("routes = %+v", snapshot.Routes)
	}
	if snapshot.Revision != authed.DesiredRevision {
		t.Fatalf("snapshot revision %d != desired %d", snapshot.Revision, authed.DesiredRevision)
	}

	// 5. ACK applied within the window.
	authed2, _ := service.AuthenticateIdentity(ctx, enrolled.IdentityFingerprint)
	if err := service.AckApplied(ctx, authed2, snapshot.Revision, ""); err != nil {
		t.Fatalf("AckApplied: %v", err)
	}
	final, err := service.GetGateway(ctx, gw.ID)
	if err != nil {
		t.Fatal(err)
	}
	if final.State != StateReady || final.AppliedRevision != snapshot.Revision {
		t.Fatalf("gateway after ACK = %+v", final)
	}

	// 6. ACK beyond the desired window is stale.
	if err := service.AckApplied(ctx, authed2, snapshot.Revision+10, ""); !strings.Contains(err.Error(), "outside the desired window") {
		t.Fatalf("stale ACK error = %v", err)
	}

	// 7. ACK with a failure code does not advance applied_revision or set Ready.
	if _, err := service.BumpDesiredRevision(ctx, gw.ID); err != nil {
		t.Fatal(err)
	}
	authed3, _ := service.AuthenticateIdentity(ctx, enrolled.IdentityFingerprint)
	desired := authed3.DesiredRevision
	if err := service.AckApplied(ctx, authed3, desired, "LISTENER_BIND_CONFLICT"); err != nil {
		t.Fatalf("AckApplied failure: %v", err)
	}
	afterFailure, _ := service.GetGateway(ctx, gw.ID)
	if afterFailure.State == StateReady {
		t.Fatal("failed application produced Ready")
	}
	if afterFailure.AppliedRevision >= desired {
		t.Fatalf("applied revision advanced past failure: %d >= %d", afterFailure.AppliedRevision, desired)
	}
	// The journal records the failure.
	var failureCode string
	if err := db.Pool.QueryRow(ctx, `
		SELECT failure_code FROM gateway_delivery_journal
		WHERE gateway_id = $1 ORDER BY revision DESC LIMIT 1
	`, gw.ID).Scan(&failureCode); err != nil {
		t.Fatal(err)
	}
	if failureCode != "LISTENER_BIND_CONFLICT" {
		t.Fatalf("journal failure code = %q", failureCode)
	}
}
