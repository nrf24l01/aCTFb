package builder

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

func openBuilderDB(t *testing.T, ctx context.Context) *postgres.DB {
	t.Helper()
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL builder tests")
	}
	admin, err := openAdmin(t, dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := "actfb_builder_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.ExecContext(context.Background(), "DROP SCHEMA IF EXISTS "+schema+" CASCADE")
		_ = admin.Close()
	})
	db := openSchemaDB(t, ctx, dsn, schema)
	return db
}

func seedProjectRow(t *testing.T, ctx context.Context, db *postgres.DB) (uuid.UUID, uuid.UUID) {
	t.Helper()
	owner := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1, $2, $3, 'x', true)
	`, owner, "b-"+owner.String()[:12], "b-"+owner.String()[:12]+"@example.test"); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	id := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO projects (id, owner_id, slug, name, kind, access_scope, repo_path)
		VALUES ($1, $2, $3, 'Builder', 'TASK', 'PRIVATE', 'p/builder.git')
	`, id, owner, "b-"+strings.ReplaceAll(id.String(), "-", "")[:12]); err != nil {
		t.Fatalf("seed project: %v", err)
	}
	return id, owner
}

func seedArtifactRow(t *testing.T, ctx context.Context, db *postgres.DB, projectID uuid.UUID) uuid.UUID {
	t.Helper()
	id := uuid.New()
	digest := "sha256:" + strings.ReplaceAll(id.String(), "-", "") + strings.ReplaceAll(uuid.NewString(), "-", "")
	if len(digest) != 71 {
		t.Fatalf("digest length %d", len(digest))
	}
	err := db.Pool.QueryRow(ctx, `
		INSERT INTO artifacts (project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind)
		VALUES ($1, $2, 'application/vnd.oci.image.manifest.v1+json', 10, 10, 'build')
		RETURNING id
	`, projectID, digest).Scan(&id)
	if err != nil {
		t.Fatalf("seed artifact: %v", err)
	}
	return id
}

func TestBuildJobLifecycleAndDedup(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	db := openBuilderDB(t, ctx)
	jobs, err := NewJobService(db)
	if err != nil {
		t.Fatalf("NewJobService: %v", err)
	}
	projectID, actor := seedProjectRow(t, ctx, db)
	inputHash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

	// Enqueue twice: converge onto one row.
	first, err := jobs.Enqueue(ctx, &projectID, inputHash, "author", actor)
	if err != nil {
		t.Fatalf("Enqueue: %v", err)
	}
	second, err := jobs.Enqueue(ctx, &projectID, inputHash, "author", actor)
	if err != nil {
		t.Fatalf("Enqueue again: %v", err)
	}
	if first.ID != second.ID {
		t.Fatalf("dedupe failed: %s != %s", first.ID, second.ID)
	}

	// Claim with lease and fencing generation.
	claimed, generation, err := jobs.Claim(ctx, first.ID, "worker-1", 30*time.Second)
	if err != nil {
		t.Fatalf("Claim: %v", err)
	}
	if claimed.State != StatePreparing || generation != 1 {
		t.Fatalf("claimed state = %s generation = %d", claimed.State, generation)
	}

	// A second claim while the lease is live conflicts.
	if _, _, err := jobs.Claim(ctx, first.ID, "worker-2", 30*time.Second); err == nil {
		t.Fatal("double claim succeeded")
	}

	// Stale-generation advance is rejected.
	if err := jobs.Advance(ctx, first.ID, generation+5, StateBuilding); err == nil {
		t.Fatal("stale generation advance succeeded")
	}
	if err := jobs.Advance(ctx, first.ID, generation, StateBuilding); err != nil {
		t.Fatalf("Advance: %v", err)
	}

	// Complete seals the output artifact reference (seed a real artifact row).
	output := seedArtifactRow(t, ctx, db, projectID)
	if err := jobs.Complete(ctx, first.ID, generation, output); err != nil {
		t.Fatalf("Complete: %v", err)
	}
	final, err := jobs.GetJob(ctx, first.ID)
	if err != nil {
		t.Fatalf("GetJob: %v", err)
	}
	if final.State != StateSucceeded || final.OutputArtifactID == nil || *final.OutputArtifactID != output {
		t.Fatalf("final job = %+v", final)
	}

	// After terminal state, a new Enqueue with the same input dedupes onto the
	// successful job (cache hit semantics).
	third, err := jobs.Enqueue(ctx, &projectID, inputHash, "author", actor)
	if err != nil {
		t.Fatalf("Enqueue after success: %v", err)
	}
	if third.ID != first.ID || third.State != StateSucceeded {
		t.Fatalf("post-success enqueue returned %s state=%s", third.ID, third.State)
	}
}

func TestBuildJobReclaimAfterLeaseExpiry(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	db := openBuilderDB(t, ctx)
	jobs, err := NewJobService(db)
	if err != nil {
		t.Fatalf("NewJobService: %v", err)
	}
	projectID, owner := seedProjectRow(t, ctx, db)
	job, err := jobs.Enqueue(ctx, &projectID, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "author", owner)
	if err != nil {
		t.Fatalf("Enqueue: %v", err)
	}
	if _, _, err := jobs.Claim(ctx, job.ID, "worker-crash", time.Nanosecond); err != nil {
		t.Fatalf("Claim: %v", err)
	}
	// Lease is already expired (1ns): the job is reclaimable.
	reclaimable, err := jobs.Reclaimable(ctx, 10)
	if err != nil {
		t.Fatalf("Reclaimable: %v", err)
	}
	found := false
	for _, candidate := range reclaimable {
		if candidate.ID == job.ID {
			found = true
		}
	}
	if !found {
		t.Fatalf("expired job not reclaimable: %+v", reclaimable)
	}
	// A crashed worker's lease can be taken over.
	taken, generation, err := jobs.Claim(ctx, job.ID, "worker-2", 30*time.Second)
	if err != nil {
		t.Fatalf("takeover claim: %v", err)
	}
	if taken.State != StatePreparing || generation != 2 {
		t.Fatalf("takeover = %s gen %d", taken.State, generation)
	}
}

var _ = filepath.Join
