package builder

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/artifact"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/project"
)

func dockerAvailableForBuilder() bool {
	if _, err := os.Stat("/var/run/docker.sock"); err != nil {
		return false
	}
	return true
}

func seedBuilderImage(t *testing.T) {
	t.Helper()
	if _, err := exec.Command("docker", "image", "inspect", "alpine:3.20").CombinedOutput(); err != nil {
		if out, pullErr := exec.Command("docker", "pull", "alpine:3.20").CombinedOutput(); pullErr != nil {
			t.Skipf("test image unavailable: %v (%s)", pullErr, strings.TrimSpace(string(out)))
		}
	}
}

func commitTree(files map[string]project.CommitFile) map[string]project.CommitFile {
	return files
}

// The enqueue+payload contract: EnqueueWithPayload stores the tree and
// recipe keyed by the input hash, and QueuedJobs surfaces only claimable
// jobs. A second enqueue with the same input hash dedupes onto the same job
// and never duplicates the payload.
func TestEnqueueWithPayloadAndQueue(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	db := openBuilderDB(t, ctx)
	jobs, err := NewJobService(db)
	if err != nil {
		t.Fatalf("NewJobService: %v", err)
	}
	projectID, owner := seedProjectRow(t, ctx, db)

	tree := map[string]project.CommitFile{
		"Dockerfile": {Path: "Dockerfile", Mode: "100644", Content: []byte("FROM alpine:3.20\n")},
	}
	payload := BuildPayload{
		Tree:     tree,
		Recipe:   Recipe{Dockerfile: "Dockerfile", Context: "."},
		Platform: "linux/amd64",
	}
	inputHash := InputHash(tree, payload.Recipe, payload.Platform, BuilderVersion)

	job, err := jobs.EnqueueWithPayload(ctx, &projectID, inputHash, "author", owner, payload)
	if err != nil {
		t.Fatalf("EnqueueWithPayload: %v", err)
	}

	loaded, err := jobs.LoadPayload(ctx, inputHash)
	if err != nil {
		t.Fatalf("LoadPayload: %v", err)
	}
	if loaded.Recipe.Dockerfile != "Dockerfile" || loaded.Platform != "linux/amd64" {
		t.Fatalf("payload = %+v", loaded)
	}
	if len(loaded.Tree) != 1 {
		t.Fatalf("payload tree = %d files", len(loaded.Tree))
	}

	queued, err := jobs.QueuedJobs(ctx, 10)
	if err != nil {
		t.Fatalf("QueuedJobs: %v", err)
	}
	found := false
	for _, candidate := range queued {
		if candidate.ID == job.ID {
			found = true
		}
	}
	if !found {
		t.Fatalf("queued job missing: %+v", queued)
	}

	again, err := jobs.EnqueueWithPayload(ctx, &projectID, inputHash, "author", owner, payload)
	if err != nil {
		t.Fatalf("EnqueueWithPayload again: %v", err)
	}
	if again.ID != job.ID {
		t.Fatal("dedupe failed")
	}
	var payloadCount int
	if err := db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM build_payloads WHERE input_hash = $1`, inputHash).Scan(&payloadCount); err != nil {
		t.Fatalf("count payloads: %v", err)
	}
	if payloadCount != 1 {
		t.Fatalf("payload rows = %d, want 1", payloadCount)
	}
}

// The worker loop processes a queued job end to end with the real Docker
// runner: QUEUED → PREPARING → BUILDING → SUCCEEDED with a registered output
// artifact (gated on docker availability).
func TestWorkerLoopProcessesQueuedJob(t *testing.T) {
	if !dockerAvailableForBuilder() {
		t.Skip("docker daemon unavailable")
	}
	seedBuilderImage(t)
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db := openBuilderDB(t, ctx)
	jobs, err := NewJobService(db)
	if err != nil {
		t.Fatalf("NewJobService: %v", err)
	}
	projectID, owner := seedProjectRow(t, ctx, db)

	dockerfile := "FROM alpine:3.20\nRUN echo built > /etc/marker\n"
	tree := map[string]project.CommitFile{
		"Dockerfile": {Path: "Dockerfile", Mode: "100644", Content: []byte(dockerfile)},
	}
	payload := BuildPayload{
		Tree:     tree,
		Recipe:   Recipe{Dockerfile: "Dockerfile", Context: "."},
		Platform: "linux/amd64",
	}
	inputHash := InputHash(tree, payload.Recipe, payload.Platform, BuilderVersion)
	job, err := jobs.EnqueueWithPayload(ctx, &projectID, inputHash, "author", owner, payload)
	if err != nil {
		t.Fatalf("EnqueueWithPayload: %v", err)
	}

	registrar := dbRegistrar{db: db, projectID: projectID}
	worker := NewWorker(jobs, nil, WorkerOptions{OwnerName: "worker-test", Lease: 5 * time.Minute, Artifacts: registrar})
	if err := worker.ProcessOne(ctx); err != nil {
		t.Fatalf("ProcessOne: %v", err)
	}

	final, err := jobs.GetJob(ctx, job.ID)
	if err != nil {
		t.Fatalf("GetJob: %v", err)
	}
	if final.State != StateSucceeded {
		t.Fatalf("state = %s, want SUCCEEDED", final.State)
	}
	if final.OutputArtifactID == nil {
		t.Fatal("no output artifact registered")
	}
	var digest string
	if err := db.Pool.QueryRow(ctx, `SELECT digest FROM artifacts WHERE id = $1`, *final.OutputArtifactID).Scan(&digest); err != nil {
		t.Fatalf("artifact read: %v", err)
	}
	if len(digest) < 10 {
		t.Fatalf("digest = %q", digest)
	}
}

// A build failure seals the job FAILED with a bounded error code and no
// output artifact.
func TestWorkerLoopSealsFailedBuild(t *testing.T) {
	if !dockerAvailableForBuilder() {
		t.Skip("docker daemon unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db := openBuilderDB(t, ctx)
	jobs, err := NewJobService(db)
	if err != nil {
		t.Fatalf("NewJobService: %v", err)
	}
	projectID, owner := seedProjectRow(t, ctx, db)

	tree := map[string]project.CommitFile{
		"Dockerfile": {Path: "Dockerfile", Mode: "100644", Content: []byte("FROM alpine:3.20\nRUN exit 1\n")},
	}
	payload := BuildPayload{
		Tree:     tree,
		Recipe:   Recipe{Dockerfile: "Dockerfile", Context: "."},
		Platform: "linux/amd64",
	}
	inputHash := InputHash(tree, payload.Recipe, payload.Platform, BuilderVersion)
	job, err := jobs.EnqueueWithPayload(ctx, &projectID, inputHash, "author", owner, payload)
	if err != nil {
		t.Fatalf("EnqueueWithPayload: %v", err)
	}

	registrar := dbRegistrar{db: db, projectID: projectID}
	worker := NewWorker(jobs, nil, WorkerOptions{OwnerName: "worker-test", Lease: 5 * time.Minute, Artifacts: registrar})
	// A failed build is an expected outcome: the worker seals the job, so
	// ProcessOne must not return it as an operational error.
	if err := worker.ProcessOne(ctx); err != nil {
		t.Fatalf("ProcessOne returned an operational error for a build failure: %v", err)
	}

	final, err := jobs.GetJob(ctx, job.ID)
	if err != nil {
		t.Fatalf("GetJob: %v", err)
	}
	if final.State != StateFailed {
		t.Fatalf("state = %s, want FAILED", final.State)
	}
	if final.ErrorCode == nil || *final.ErrorCode == "" {
		t.Fatal("no error code recorded")
	}
	if final.OutputArtifactID != nil {
		t.Fatal("failed build registered an output artifact")
	}
}

var _ = commitTree
var _ = uuid.Nil

// dbRegistrar registers real artifact rows so the build_jobs FK resolves.
type dbRegistrar struct {
	db        dbConn
	projectID uuid.UUID
}

type dbConn = *postgres.DB

func (r dbRegistrar) RegisterBlob(ctx context.Context, actor authorization.Principal, input artifact.RegisterInput) (*artifact.Artifact, error) {
	row := &artifact.Artifact{}
	err := r.db.Pool.QueryRow(ctx, `
		INSERT INTO artifacts (project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state)
		VALUES ($1,$2,$3,0,0,$4,'PENDING')
		RETURNING id, project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state, created_at
	`, r.projectID, input.Digest, input.MediaType, input.SourceKind).Scan(
		&row.ID, &row.ProjectID, &row.Digest, &row.MediaType, &row.PhysicalBytes, &row.VirtualBytes, &row.SourceKind, &row.State, &row.CreatedAt,
	)
	return row, err
}

func (r dbRegistrar) ActivateBlob(ctx context.Context, actor authorization.Principal, digest string) (*artifact.Artifact, error) {
	row := &artifact.Artifact{}
	err := r.db.Pool.QueryRow(ctx, `
		UPDATE artifacts SET state = 'ACTIVE' WHERE digest = $1
		RETURNING id, project_id, digest, media_type, physical_bytes, virtual_bytes, source_kind, state, created_at
	`, digest).Scan(
		&row.ID, &row.ProjectID, &row.Digest, &row.MediaType, &row.PhysicalBytes, &row.VirtualBytes, &row.SourceKind, &row.State, &row.CreatedAt,
	)
	return row, err
}

func (r dbRegistrar) PutBlob(ctx context.Context, digest string, payload []byte) error {
	return nil // no object storage in this test
}



// Review Important 3: two concurrent ProcessOne calls must claim DIFFERENT
// jobs (SKIP LOCKED), never the same one.
func TestConcurrentWorkersClaimDifferentJobs(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openBuilderDB(t, ctx)
	jobs, err := NewJobService(db)
	if err != nil {
		t.Fatalf("NewJobService: %v", err)
	}
	projectID, owner := seedProjectRow(t, ctx, db)

	// Enqueue two distinct jobs (different trees → different input hashes).
	enqueued := map[uuid.UUID]bool{}
	for i, content := range []string{"FROM alpine:3.20\nRUN echo a > /etc/m\n", "FROM alpine:3.20\nRUN echo b > /etc/m\n"} {
		tree := map[string]project.CommitFile{
			"Dockerfile": {Path: "Dockerfile", Mode: "100644", Content: []byte(content)},
		}
		payload := BuildPayload{Tree: tree, Recipe: Recipe{Dockerfile: "Dockerfile", Context: "."}, Platform: "linux/amd64"}
		hash := InputHash(tree, payload.Recipe, payload.Platform, BuilderVersion)
		job, err := jobs.EnqueueWithPayload(ctx, &projectID, hash, "author", owner, payload)
		if err != nil {
			t.Fatalf("enqueue %d: %v", i, err)
		}
		enqueued[job.ID] = true
	}
	if len(enqueued) != 2 {
		t.Fatalf("dedupe collapsed distinct jobs: %d unique", len(enqueued))
	}

	// Two concurrent claims must get different jobs.
	type claimResult struct {
		id  uuid.UUID
		err error
	}
	results := make(chan claimResult, 2)
	for worker := 0; worker < 2; worker++ {
		go func(n int) {
			claimed, _, err := jobs.ClaimNextQueued(ctx, fmt.Sprintf("worker-%d", n), 5*time.Minute)
			results <- claimResult{func() uuid.UUID {
				if claimed == nil {
					return uuid.Nil
				}
				return claimed.ID
			}(), err}
		}(worker)
	}
	seen := map[uuid.UUID]bool{}
	for i := 0; i < 2; i++ {
		result := <-results
		if result.err != nil {
			t.Fatalf("claim %d: %v", i, result.err)
		}
		if result.id == uuid.Nil {
			t.Fatalf("claim %d returned nil job with no error", i)
		}
		if seen[result.id] {
			t.Fatal("two workers claimed the SAME job")
		}
		seen[result.id] = true
	}
}

// Review Important 2: without a registrar the job seals FAILED with
// ARTIFACT_REGISTER — never a dishonest SUCCEEDED with a nil output.
func TestWorkerLoopNoRegistrarSealsFailed(t *testing.T) {
	if !dockerAvailableForBuilder() {
		t.Skip("docker daemon unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db := openBuilderDB(t, ctx)
	jobs, err := NewJobService(db)
	if err != nil {
		t.Fatalf("NewJobService: %v", err)
	}
	projectID, owner := seedProjectRow(t, ctx, db)

	tree := map[string]project.CommitFile{
		"Dockerfile": {Path: "Dockerfile", Mode: "100644", Content: []byte("FROM alpine:3.20\n")},
	}
	payload := BuildPayload{Tree: tree, Recipe: Recipe{Dockerfile: "Dockerfile", Context: "."}, Platform: "linux/amd64"}
	inputHash := InputHash(tree, payload.Recipe, payload.Platform, BuilderVersion)
	job, err := jobs.EnqueueWithPayload(ctx, &projectID, inputHash, "author", owner, payload)
	if err != nil {
		t.Fatalf("EnqueueWithPayload: %v", err)
	}

	worker := NewWorker(jobs, nil, WorkerOptions{OwnerName: "worker-test", Lease: 5 * time.Minute})
	// The missing registrar is an operational misconfiguration surfaced to
	// the caller AND sealed on the job.
	if err := worker.ProcessOne(ctx); err == nil {
		t.Fatal("ProcessOne succeeded without a registrar")
	}

	final, err := jobs.GetJob(ctx, job.ID)
	if err != nil {
		t.Fatalf("GetJob: %v", err)
	}
	if final.State != StateFailed {
		t.Fatalf("state = %s, want FAILED", final.State)
	}
	if final.ErrorCode == nil || *final.ErrorCode != "ARTIFACT_REGISTER" {
		t.Fatalf("error code = %v, want ARTIFACT_REGISTER", final.ErrorCode)
	}
	if final.OutputArtifactID != nil {
		t.Fatal("nil-registrar run registered an output artifact")
	}
}
