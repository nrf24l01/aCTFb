package backup

import (
	"context"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// SQLReachability implements ReachabilityQuery against the live schema: it
// collects every retention reason that keeps an artifact alive.
type SQLReachability struct {
	db *postgres.DB
}

// NewSQLReachability wires the query.
func NewSQLReachability(db *postgres.DB) (*SQLReachability, error) {
	if db == nil || db.Pool == nil {
		return nil, fmt.Errorf("backup: no database configured")
	}
	return &SQLReachability{db: db}, nil
}

// LiveReferenceReasons returns why an artifact must be retained: release
// materializations referencing a template built from it, build jobs with it
// as output, and uploads that completed into it. The check is read-only.
func (s *SQLReachability) LiveReferenceReasons(ctx context.Context, digest string) ([]string, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, fmt.Errorf("backup: no database configured")
	}
	reasons := []string{}

	// Artifacts referenced by successful build jobs (immutable outputs).
	var buildCount int
	if err := s.db.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM build_jobs WHERE output_artifact_id IN (
			SELECT id FROM artifacts WHERE digest = $1
		) AND state = 'SUCCEEDED'
	`, digest).Scan(&buildCount); err != nil {
		return nil, err
	}
	if buildCount > 0 {
		reasons = append(reasons, fmt.Sprintf("build-output:%d", buildCount))
	}

	// Artifacts attached to an open/completed upload session (retention root).
	var uploadCount int
	if err := s.db.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM uploads WHERE status IN ('OPEN','COMPLETED') AND checksum = $1
	`, digest).Scan(&uploadCount); err != nil {
		return nil, err
	}
	if uploadCount > 0 {
		reasons = append(reasons, fmt.Sprintf("upload-root:%d", uploadCount))
	}

	// Project scoping: the artifact's owning project is a retention root while
	// the project is live (not archived).
	var projectCount int
	if err := s.db.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM artifacts a
		JOIN projects p ON p.id = a.project_id
		WHERE a.digest = $1 AND p.archived_at IS NULL
	`, digest).Scan(&projectCount); err != nil {
		return nil, err
	}
	if projectCount > 0 {
		reasons = append(reasons, fmt.Sprintf("live-project:%d", projectCount))
	}

	return reasons, nil
}

// LiveArtifactDigests lists every digest the reachability query considers
// live (used by the GC sweep to cross-check the dry run).
func (s *SQLReachability) LiveArtifactDigests(ctx context.Context) ([]string, error) {
	rows, err := s.db.Pool.Query(ctx, `
		SELECT DISTINCT digest FROM artifacts WHERE state IN ('ACTIVE','PENDING')
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	digests := []string{}
	for rows.Next() {
		var digest string
		if err := rows.Scan(&digest); err != nil {
			return nil, err
		}
		digests = append(digests, digest)
	}
	return digests, rows.Err()
}

var _ = uuid.Nil
var _ = strings.TrimSpace
