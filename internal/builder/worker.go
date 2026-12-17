package builder

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/artifact"
	"github.com/nrf24l01/actfb/internal/authorization"
)

// authActorAlias is the artifact service's principal type.
type authActorAlias = authorization.Principal

// systemActor is the trusted worker identity for artifact registration.
func systemActor() authorization.Principal {
	return authorization.Principal{UserID: uuid.MustParse("00000000-0000-0000-0000-000000000001")}
}

// sha256Sum hex-encodes the digest of bytes.
func sha256Sum(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// WorkerOptions bounds one worker.
type WorkerOptions struct {
	// OwnerName identifies this worker in lease rows.
	OwnerName string
	// Lease bounds one claim.
	Lease time.Duration
	// Platform defaults to linux/amd64.
	Platform string
	// Runner overrides the docker runner (tests).
	Runner Runner
	// Artifacts registers build outputs (nil in tests that only exercise state
	// transitions without S3).
	Artifacts ArtifactRegistrar
}

// ArtifactRegistrar is the narrow artifact-registration seam.
type ArtifactRegistrar interface {
	RegisterBlob(ctx context.Context, actor authActor, input artifact.RegisterInput) (*artifact.Artifact, error)
	ActivateBlob(ctx context.Context, actor authActor, digest string) (*artifact.Artifact, error)
	PutBlob(ctx context.Context, digest string, payload []byte) error
}

// authActor aliases the artifact principal.
type authActor = authActorAlias

// Worker consumes queued build jobs.
type Worker struct {
	jobs     *JobService
	runner   Runner
	options  WorkerOptions
	artifact ArtifactRegistrar
}

// NewWorker wires one worker.
func NewWorker(jobs *JobService, runner Runner, options WorkerOptions) *Worker {
	if runner == nil {
		runner = NewDockerRunner(RunnerOptions{
			Timeout: 10 * time.Minute,
			Platform: firstNonEmpty(options.Platform, "linux/amd64"),
		})
	}
	if options.OwnerName == "" {
		options.OwnerName = "build-worker"
	}
	if options.Lease <= 0 {
		options.Lease = 10 * time.Minute
	}
	return &Worker{jobs: jobs, runner: runner, options: options, artifact: options.Artifacts}
}

// ProcessOne claims and processes one queued job. A build failure is an
// expected outcome (the job is sealed FAILED); an operational error (claim
// conflict, infrastructure) is returned to the caller.
func (w *Worker) ProcessOne(ctx context.Context) error {
	// Atomic claim: SKIP LOCKED so two concurrent workers get different jobs
	// and neither starves (review Important 3).
	claimed, generation, err := w.jobs.ClaimNextQueued(ctx, w.options.OwnerName, w.options.Lease)
	if err != nil {
		return fmt.Errorf("builder: claim: %w", err)
	}
	if claimed == nil {
		return nil
	}
	payload, err := w.jobs.LoadPayload(ctx, claimed.InputHash)
	if err != nil {
		_ = w.jobs.Fail(ctx, claimed.ID, generation, "PAYLOAD_MISSING")
		return fmt.Errorf("builder: load payload for %s: %w", claimed.ID, err)
	}

	tree := payload.Tree

	if err := w.jobs.Advance(ctx, claimed.ID, generation, StateBuilding); err != nil {
		return fmt.Errorf("builder: advance %s: %w", claimed.ID, err)
	}

	result, buildErr := w.runner.Build(ctx, BuildRequest{
		Tree:       tree,
		Recipe:     payload.Recipe,
		Platform:   firstNonEmpty(payload.Platform, "linux/amd64"),
		TrustScope: claimed.Scope,
	})
	if buildErr != nil {
		// Sealed FAILED with a bounded code; the log tail stays in the runner
		// layer and never reaches the job row.
		_ = w.jobs.Fail(ctx, claimed.ID, generation, "BUILD_FAILED")
		return nil
	}

	// Seal the output: register the artifact and complete the job. Without a
	// registrar the job seals FAILED (never a dishonest SUCCEEDED with a nil
	// output reference — review Important 2).
	if err := w.jobs.Advance(ctx, claimed.ID, generation, StateVerifying); err != nil {
		return fmt.Errorf("builder: advance %s: %w", claimed.ID, err)
	}
	if w.artifact == nil {
		_ = w.jobs.Fail(ctx, claimed.ID, generation, "ARTIFACT_REGISTER")
		return fmt.Errorf("builder: no artifact registrar configured; job %s sealed FAILED", claimed.ID)
	}
	artifactRow, regErr := w.registerOutput(ctx, result)
	if regErr != nil {
		_ = w.jobs.Fail(ctx, claimed.ID, generation, "ARTIFACT_REGISTER")
		return fmt.Errorf("builder: register output for %s: %w", claimed.ID, regErr)
	}
	if err := w.jobs.Complete(ctx, claimed.ID, generation, artifactRow.ID); err != nil {
		return fmt.Errorf("builder: complete %s: %w", claimed.ID, err)
	}
	return nil
}

// registerOutput records the built image as an immutable artifact. The row is
// an explicit registry reference (not image bytes): provenance carries the
// image identity so GC/restore treat it as a pointer, never as content.
func (w *Worker) registerOutput(ctx context.Context, result *BuildResult) (*artifact.Artifact, error) {
	digest := imageDigest(result)
	if _, err := w.artifact.RegisterBlob(ctx, systemActor(), artifact.RegisterInput{
		Digest:       digest,
		MediaType:    "application/vnd.oci.image.manifest.v1+json",
		PhysicalSize: 0,
		SourceKind:   artifact.SourceBuild,
		Provenance: map[string]any{
			"kind":        "registry-reference",
			"imageId":     result.ImageID,
			"imageDigest": result.ImageDigest,
			"platform":    result.Platform,
		},
	}); err != nil {
		return nil, err
	}
	// The image identity IS the blob content for registry-backed builds: the
	// bytes are the image manifest reference, not the whole image.
	if err := w.artifact.PutBlob(ctx, digest, []byte(imageIdentity(result))); err != nil {
		return nil, err
	}
	return w.artifact.ActivateBlob(ctx, systemActor(), digest)
}

// imageDigest derives the content digest of one build output from its image
// identity (the sha256 of the image reference bytes — stable across workers
// on the same input).
func imageDigest(result *BuildResult) string {
	identity := imageIdentity(result)
	sum := sha256Sum([]byte(identity))
	return "sha256:" + sum
}

// imageIdentity is the stable identity string of one build output.
func imageIdentity(result *BuildResult) string {
	identity := result.ImageID
	if result.ImageDigest != "" {
		identity = result.ImageDigest
	}
	return identity
}

var _ = strings.TrimSpace
