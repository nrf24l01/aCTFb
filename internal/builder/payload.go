package builder

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/project"
)



func decodeBase64(encoded string) ([]byte, error) {
	if encoded == "" {
		return nil, nil
	}
	return base64.StdEncoding.DecodeString(encoded)
}

func encodeBase64(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	return base64.StdEncoding.EncodeToString(data)
}

// BuildPayload is the durable build input: the effective tree, the recipe and
// the platform, keyed by the build input hash (migration 030). The queue
// carries only the job id and input hash; a worker resolves what to build
// from here so a replayed message can never build the wrong bytes. The tree
// is the runner-facing shape; encodeTree wires it into the stored JSON form.
type BuildPayload struct {
	Tree     map[string]project.CommitFile `json:"-"`
	Recipe   Recipe                        `json:"recipe"`
	Platform string                        `json:"platform"`
}

// projectTreeFile is the stored JSON wire shape for one tree file.
type projectTreeFile struct {
	Path          string `json:"path"`
	Mode          string `json:"mode"`
	ContentBase64 string `json:"contentB64"`
}

// EnqueueWithPayload dedupes by input hash and stores the build payload so
// the worker resolves the exact inputs.
func (s *JobService) EnqueueWithPayload(ctx context.Context, projectID *uuid.UUID, inputHash, scope string, actor uuid.UUID, payload BuildPayload) (*BuildJob, error) {
	job, err := s.Enqueue(ctx, projectID, inputHash, scope, actor)
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(storedPayload{Tree: encodeTree(payload.Tree), Recipe: payload.Recipe, Platform: payload.Platform})
	// Bound the payload: a huge package fails with a clear code at enqueue
	// time, never an opaque JSONB failure (review minor).
	if len(raw) > maxPayloadBytes {
		return nil, fmt.Errorf("%w: build payload %d exceeds %d bytes", ErrPayloadTooLarge, len(raw), maxPayloadBytes)
	}
	if err != nil {
		return nil, fmt.Errorf("builder: payload marshal: %w", err)
	}
	if _, err := s.db.Pool.Exec(ctx, `
		INSERT INTO build_payloads (input_hash, project_id, payload, created_by)
		VALUES ($1,$2,$3::jsonb,$4)
		ON CONFLICT (input_hash) DO NOTHING
	`, inputHash, projectID, raw, actor); err != nil {
		return nil, fmt.Errorf("builder: payload store: %w", err)
	}
	return job, nil
}

// LoadPayload reads the durable build input for one hash.
func (s *JobService) LoadPayload(ctx context.Context, inputHash string) (*BuildPayload, error) {
	var raw []byte
	err := s.db.Pool.QueryRow(ctx, `SELECT payload FROM build_payloads WHERE input_hash = $1`, inputHash).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("builder: payload load: %w", err)
	}
	var stored storedPayload
	if err := json.Unmarshal(raw, &stored); err != nil {
		return nil, fmt.Errorf("builder: payload decode: %w", err)
	}
	tree, err := decodeTree(stored.Tree)
	if err != nil {
		return nil, err
	}
	return &BuildPayload{Tree: tree, Recipe: stored.Recipe, Platform: stored.Platform}, nil
}

// maxPayloadBytes bounds the durable build payload (64 MiB).
const maxPayloadBytes = 64 << 20

// ErrPayloadTooLarge reports a build payload beyond the durable bound.
var ErrPayloadTooLarge = errors.New("builder: build payload too large")

// storedPayload is the on-disk wire shape.
type storedPayload struct {
	Tree     map[string]projectTreeFile `json:"tree"`
	Recipe   Recipe                     `json:"recipe"`
	Platform string                     `json:"platform"`
}

// QueuedJobs surfaces claimable jobs (QUEUED state) oldest first.
func (s *JobService) QueuedJobs(ctx context.Context, limit int) ([]*BuildJob, error) {
	if limit <= 0 || limit > 50 {
		limit = 10
	}
	rows, err := s.db.Pool.Query(ctx, `
		SELECT id, project_id, input_hash, scope, state, stage_since, lease_owner,
		       lease_expires_at, fencing_generation, output_artifact_id, error_code, created_at
		FROM build_jobs WHERE state = 'QUEUED'
		ORDER BY created_at
		LIMIT $1
	`, limit)
	if err != nil {
		return nil, fmt.Errorf("builder: queued jobs: %w", err)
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

// decodeTree converts the stored wire tree into the runner's file shape.
func decodeTree(wire map[string]projectTreeFile) (map[string]project.CommitFile, error) {
	out := make(map[string]project.CommitFile, len(wire))
	for path, file := range wire {
		content, err := decodeBase64(file.ContentBase64)
		if err != nil {
			return nil, fmt.Errorf("builder: tree file %q: %w", path, err)
		}
		out[path] = project.CommitFile{Path: path, Mode: file.Mode, Content: content}
	}
	return out, nil
}

// encodeTree converts a runner file map into the stored wire shape.
func encodeTree(files map[string]project.CommitFile) map[string]projectTreeFile {
	out := make(map[string]projectTreeFile, len(files))
	for path, file := range files {
		out[path] = projectTreeFile{Path: path, Mode: file.Mode, ContentBase64: encodeBase64(file.Content)}
	}
	return out
}

var _ = time.Second
var _ = uuid.Nil
var _ = postgres.DB{}
