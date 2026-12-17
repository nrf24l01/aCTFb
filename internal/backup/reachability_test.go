package backup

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

// openBackupTestDB isolates one schema for the reachability tests.
func openBackupTestDB(t *testing.T, ctx context.Context) *postgres.DB {
	t.Helper()
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL tests")
	}
	admin, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := admin.Ping(); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	schema := "actfb_backup_" + strings.ReplaceAll(uuid.NewString(), "-", "")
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

// A21 against real PostgreSQL: live dependencies retain, orphans classify.
func TestReachabilityAgainstRealSchema(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openBackupTestDB(t, ctx)
	query, err := NewSQLReachability(db)
	if err != nil {
		t.Fatalf("NewSQLReachability: %v", err)
	}

	ownerID := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1,$2,$3,'x',true)
	`, ownerID, "backup-owner", "backup-owner@example.test"); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	var projectID string
	if err := db.Pool.QueryRow(ctx, `
		INSERT INTO projects (owner_id, slug, name, kind, access_scope, repo_path)
		VALUES ($1,'backup-p','Backup','ENVIRONMENT','PRIVATE','p/backup.git') RETURNING id
	`, ownerID).Scan(&projectID); err != nil {
		t.Fatalf("seed project: %v", err)
	}

	liveDigest := "sha256:" + strings.Repeat("aa", 32)
	var liveArtifact string
	if err := db.Pool.QueryRow(ctx, `
		INSERT INTO artifacts (project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state)
		VALUES ($1,$2,'application/octet-stream',1024,1024,'build','ACTIVE') RETURNING id
	`, projectID, liveDigest).Scan(&liveArtifact); err != nil {
		t.Fatalf("seed artifact: %v", err)
	}

	// The "orphan" belongs to a separate archived project with no build
	// outputs: no retention reason reaches it.
	archivedOwner := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1,$2,$3,'x',true)
	`, archivedOwner, "backup-archived", "backup-archived@example.test"); err != nil {
		t.Fatalf("seed archived owner: %v", err)
	}
	var archivedProject string
	if err := db.Pool.QueryRow(ctx, `
		INSERT INTO projects (owner_id, slug, name, kind, access_scope, repo_path, archived_at)
		VALUES ($1,'backup-arch','Archived','ENVIRONMENT','PRIVATE','p/arch.git', NOW()) RETURNING id
	`, archivedOwner).Scan(&archivedProject); err != nil {
		t.Fatalf("seed archived project: %v", err)
	}
	orphanDigest := "sha256:" + strings.Repeat("cc", 32)
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO artifacts (project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state)
		VALUES ($1,$2,'application/octet-stream',1024,1024,'build','ACTIVE')
	`, archivedProject, orphanDigest); err != nil {
		t.Fatalf("seed orphan: %v", err)
	}

	results, err := GCDryRun(ctx, query, []string{liveDigest, orphanDigest})
	if err != nil {
		t.Fatalf("GCDryRun: %v", err)
	}
	for _, result := range results {
		if result.Digest == liveDigest {
			if result.Candidate {
				t.Fatalf("live artifact of an unarchived project marked as candidate: %+v", result)
			}
			found := false
			for _, reason := range result.Reasons {
				if strings.HasPrefix(reason, "live-project:") {
					found = true
				}
			}
			if !found {
				t.Fatalf("live-project reason missing: %+v", result.Reasons)
			}
		}
		if result.Digest == orphanDigest && !result.Candidate {
			t.Fatalf("orphan not marked as candidate: reasons=%v", result.Reasons)
		}
	}

	// Archiving the live project releases its retention root: its artifact
	// becomes a candidate.
	if _, err := db.Pool.Exec(ctx, `UPDATE projects SET archived_at = NOW() WHERE id = $1`, projectID); err != nil {
		t.Fatalf("archive: %v", err)
	}
	results, err = GCDryRun(ctx, query, []string{liveDigest})
	if err != nil {
		t.Fatalf("GCDryRun after archive: %v", err)
	}
	if !results[0].Candidate {
		t.Fatalf("archived project artifact still retained: %+v", results[0].Reasons)
	}
}
