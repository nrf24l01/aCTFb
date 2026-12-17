package builder

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// Job states beneath the common operation state machine.
const (
	StateQueued     = "QUEUED"
	StatePreparing  = "PREPARING"
	StateBuilding   = "BUILDING"
	StatePushing    = "PUSHING"
	StateVerifying  = "VERIFYING"
	StateSucceeded  = "SUCCEEDED"
	StateFailed     = "FAILED"
	StateCanceled   = "CANCELED"
	StateTimedOut   = "TIMED_OUT"
)

// ErrJobConflict reports a lost compare-and-swap on the job state.
var ErrJobConflict = errors.New("builder: job state changed concurrently")

// JobService owns durable build intent in PostgreSQL. Two workers racing on
// the same input converge onto one row via the input-hash uniqueness; a lost
// lease is reclaimable after expiry.
type JobService struct {
	db *postgres.DB
}

// NewJobService wires the durable job owner.
func NewJobService(db *postgres.DB) (*JobService, error) {
	if db == nil || db.Pool == nil {
		return nil, errors.New("builder: no database configured")
	}
	return &JobService{db: db}, nil
}

// BuildJob is one durable build row.
type BuildJob struct {
	ID                uuid.UUID  `json:"id"`
	ProjectID         *uuid.UUID `json:"projectId,omitempty"`
	InputHash         string     `json:"inputHash"`
	Scope             string     `json:"scope"`
	State             string     `json:"state"`
	StageSince        time.Time  `json:"stageSince"`
	LeaseOwner        *string    `json:"leaseOwner,omitempty"`
	LeaseExpiresAt    *time.Time `json:"leaseExpiresAt,omitempty"`
	FencingGeneration int64      `json:"fencingGeneration"`
	OutputArtifactID  *uuid.UUID `json:"outputArtifactId,omitempty"`
	ErrorCode         *string    `json:"errorCode,omitempty"`
	CreatedAt         time.Time  `json:"createdAt"`
}

// Enqueue deduplicates by (project, input hash, scope): an identical active or
// successful build returns the existing job, never a duplicate.
func (s *JobService) Enqueue(ctx context.Context, projectID *uuid.UUID, inputHash, scope string, actor uuid.UUID) (*BuildJob, error) {
	job := &BuildJob{}
	err := s.db.Pool.QueryRow(ctx, `
		INSERT INTO build_jobs (project_id, input_hash, scope, state, created_by)
		VALUES ($1,$2,$3,'QUEUED',$4)
		ON CONFLICT (project_id, input_hash, scope) WHERE state IN ('QUEUED','PREPARING','BUILDING','PUSHING','VERIFYING','SUCCEEDED')
		DO UPDATE SET input_hash = EXCLUDED.input_hash
		RETURNING id, project_id, input_hash, scope, state, stage_since, lease_owner,
		          lease_expires_at, fencing_generation, output_artifact_id, error_code, created_at
	`, projectID, inputHash, scope, actor).Scan(
		&job.ID, &job.ProjectID, &job.InputHash, &job.Scope, &job.State, &job.StageSince,
		&job.LeaseOwner, &job.LeaseExpiresAt, &job.FencingGeneration, &job.OutputArtifactID, &job.ErrorCode, &job.CreatedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("builder: enqueue: %w", err)
	}
	return job, nil
}

// Claim transitions QUEUED→PREPARING with a lease and bumps the fencing
// generation so a crashed worker's stale writes are rejected.
func (s *JobService) Claim(ctx context.Context, jobID uuid.UUID, owner string, lease time.Duration) (*BuildJob, int64, error) {
	job := &BuildJob{}
	err := s.db.Pool.QueryRow(ctx, `
		UPDATE build_jobs
		SET state = 'PREPARING', lease_owner = $2, lease_expires_at = NOW() + ($3 * INTERVAL '1 second'),
		    fencing_generation = fencing_generation + 1, stage_since = NOW()
		WHERE id = $1 AND (state = 'QUEUED' OR (state IN ('PREPARING','BUILDING','PUSHING','VERIFYING')
		      AND lease_expires_at < NOW()))
		RETURNING id, project_id, input_hash, scope, state, stage_since, lease_owner,
		          lease_expires_at, fencing_generation, output_artifact_id, error_code, created_at
	`, jobID, owner, lease.Seconds()).Scan(
		&job.ID, &job.ProjectID, &job.InputHash, &job.Scope, &job.State, &job.StageSince,
		&job.LeaseOwner, &job.LeaseExpiresAt, &job.FencingGeneration, &job.OutputArtifactID, &job.ErrorCode, &job.CreatedAt,
	)
	if err != nil {
		return nil, 0, ErrJobConflict
	}
	return job, job.FencingGeneration, nil
}

// Advance moves the job to the next stage under fencing.
func (s *JobService) Advance(ctx context.Context, jobID uuid.UUID, generation int64, state string) error {
	tag, err := s.db.Pool.Exec(ctx, `
		UPDATE build_jobs SET state = $3, stage_since = NOW()
		WHERE id = $1 AND fencing_generation = $2
	`, jobID, generation, state)
	if err != nil {
		return fmt.Errorf("builder: advance: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrJobConflict
	}
	return nil
}

// Complete seals a succeeded build with its output artifact.
func (s *JobService) Complete(ctx context.Context, jobID uuid.UUID, generation int64, artifactID uuid.UUID) error {
	tag, err := s.db.Pool.Exec(ctx, `
		UPDATE build_jobs SET state = 'SUCCEEDED', output_artifact_id = $3, stage_since = NOW(),
		       lease_owner = NULL, lease_expires_at = NULL
		WHERE id = $1 AND fencing_generation = $2
	`, jobID, generation, artifactID)
	if err != nil {
		return fmt.Errorf("builder: complete: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrJobConflict
	}
	return nil
}

// Fail seals a failed build with a bounded error code.
func (s *JobService) Fail(ctx context.Context, jobID uuid.UUID, generation int64, code string) error {
	tag, err := s.db.Pool.Exec(ctx, `
		UPDATE build_jobs SET state = 'FAILED', error_code = $3, stage_since = NOW(),
		       lease_owner = NULL, lease_expires_at = NULL
		WHERE id = $1 AND fencing_generation = $2
	`, jobID, generation, truncateCode(code))
	if err != nil {
		return fmt.Errorf("builder: fail: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrJobConflict
	}
	return nil
}

func truncateCode(code string) string {
	if len(code) > 64 {
		return code[:64]
	}
	return code
}

// GetJob returns one job by id.
func (s *JobService) GetJob(ctx context.Context, jobID uuid.UUID) (*BuildJob, error) {
	job := &BuildJob{}
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, project_id, input_hash, scope, state, stage_since, lease_owner,
		       lease_expires_at, fencing_generation, output_artifact_id, error_code, created_at
		FROM build_jobs WHERE id = $1
	`, jobID).Scan(
		&job.ID, &job.ProjectID, &job.InputHash, &job.Scope, &job.State, &job.StageSince,
		&job.LeaseOwner, &job.LeaseExpiresAt, &job.FencingGeneration, &job.OutputArtifactID, &job.ErrorCode, &job.CreatedAt,
	)
	if err != nil {
		return nil, ErrNotFound
	}
	return job, nil
}

// ErrNotFound reports a missing job.
var ErrNotFound = errors.New("builder: job not found")

// Reclaimable returns jobs whose leases expired mid-flight (crash recovery).
func (s *JobService) Reclaimable(ctx context.Context, limit int) ([]*BuildJob, error) {
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	rows, err := s.db.Pool.Query(ctx, `
		SELECT id, project_id, input_hash, scope, state, stage_since, lease_owner,
		       lease_expires_at, fencing_generation, output_artifact_id, error_code, created_at
		FROM build_jobs
		WHERE state IN ('PREPARING','BUILDING','PUSHING','VERIFYING') AND lease_expires_at < NOW()
		ORDER BY stage_since
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, fmt.Errorf("builder: reclaimable: %w", err)
	}
	defer rows.Close()
	jobs := []*BuildJob{}
	for rows.Next() {
		job := &BuildJob{}
		if err := rows.Scan(
			&job.ID, &job.ProjectID, &job.InputHash, &job.Scope, &job.State, &job.StageSince,
			&job.LeaseOwner, &job.LeaseExpiresAt, &job.FencingGeneration, &job.OutputArtifactID, &job.ErrorCode, &job.CreatedAt,
		); err != nil {
			return nil, err
		}
		jobs = append(jobs, job)
	}
	return jobs, rows.Err()
}

// ReleaseLease clears one job's lease so a reclaiming worker can claim it.
// The fencing generation stays: the previous worker's writes remain rejected.
func (s *JobService) ReleaseLease(ctx context.Context, jobID uuid.UUID) error {
	tag, err := s.db.Pool.Exec(ctx, `
		UPDATE build_jobs
		SET lease_owner = NULL, lease_expires_at = NULL, state = 'QUEUED', stage_since = NOW()
		WHERE id = $1 AND state IN ('PREPARING','BUILDING','PUSHING','VERIFYING')
		  AND (lease_expires_at IS NULL OR lease_expires_at < NOW())
	`, jobID)
	if err != nil {
		return fmt.Errorf("builder: release lease: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrJobConflict
	}
	return nil
}

// ClaimNextQueued claims the next QUEUED job atomically (FOR UPDATE SKIP
// LOCKED): two concurrent workers never receive the same job, so neither
// starves the other's throughput (review Important 3). The fencing
// generation increments per claim.
func (s *JobService) ClaimNextQueued(ctx context.Context, owner string, lease time.Duration) (*BuildJob, int64, error) {
	tx, err := s.db.Pool.Begin(ctx)
	if err != nil {
		return nil, 0, fmt.Errorf("builder: claim tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	job := &BuildJob{}
	var projectID *uuid.UUID
	var outputArtifactID *uuid.UUID
	var errorCode *string
	err = tx.QueryRow(ctx, `
		SELECT id, project_id, input_hash, scope, state, stage_since,
		       fencing_generation, created_at
		FROM build_jobs
		WHERE state = 'QUEUED'
		ORDER BY created_at
		LIMIT 1
		FOR UPDATE SKIP LOCKED
	`).Scan(
		&job.ID, &projectID, &job.InputHash, &job.Scope, &job.State, &job.StageSince,
		&job.FencingGeneration, &job.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, fmt.Errorf("builder: claim scan: %w", err)
	}
	job.ProjectID = projectID
	job.OutputArtifactID = outputArtifactID
	job.ErrorCode = errorCode

	generation := job.FencingGeneration + 1
	leaseExpires := time.Now().Add(lease)
	job.State = StatePreparing
	job.FencingGeneration = generation
	job.LeaseOwner = &owner
	job.LeaseExpiresAt = &leaseExpires

	if _, err := tx.Exec(ctx, `
		UPDATE build_jobs
		SET state = 'PREPARING', lease_owner = $2,
		    lease_expires_at = $3, fencing_generation = $4, stage_since = NOW()
		WHERE id = $1
	`, job.ID, owner, leaseExpires, generation); err != nil {
		return nil, 0, fmt.Errorf("builder: claim update: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, 0, err
	}
	return job, generation, nil
}
