package attackdefense

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"strings"
)

// ErrNotFound is the personal-assignment not-found error.
var ErrNotFound = errors.New("attackdefense: not found")

// isUniqueViolationErr reports a PostgreSQL unique constraint failure.
func isUniqueViolationErr(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// hashTokenVerifier derives the stored verifier for one presented token.
func hashTokenVerifier(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// insertPersonalAssignment creates the (module, user) assignment with an
// opaque repository id. Idempotent through the unique index.
func (st *Store) insertPersonalAssignment(ctx context.Context, moduleID, userID, actor uuid.UUID) (*PersonalAssignment, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, ErrNotFound
	}
	repoID := "r-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:20]
	assignment := &PersonalAssignment{}
	err := st.db.Pool.QueryRow(ctx, `
		INSERT INTO ad_personal_assignments (module_id, user_id, repo_id, starter_revision, branch, created_by)
		VALUES ($1,$2,$3,'starter-v1','main',$4)
		RETURNING id, module_id, user_id, repo_id, starter_revision, branch, head_sha, last_tested_sha, status, created_at
	`, moduleID, userID, repoID, actor).Scan(
		&assignment.ID, &assignment.ModuleID, &assignment.UserID, &assignment.RepoID,
		&assignment.StarterRevision, &assignment.Branch, &assignment.HeadSHA, &assignment.LastTestedSHA,
		&assignment.Status, &assignment.CreatedAt,
	)
	if isUniqueViolationErr(err) {
		return nil, err
	}
	if err != nil {
		return nil, fmt.Errorf("attackdefense: personal assignment insert: %w", err)
	}
	return assignment, nil
}

// personalAssignment loads one (module, user) assignment.
func (st *Store) personalAssignment(ctx context.Context, moduleID, userID uuid.UUID) (*PersonalAssignment, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, ErrNotFound
	}
	assignment := &PersonalAssignment{}
	err := st.db.Pool.QueryRow(ctx, `
		SELECT id, module_id, user_id, repo_id, starter_revision, branch, head_sha, last_tested_sha, status, created_at
		FROM ad_personal_assignments WHERE module_id = $1 AND user_id = $2
	`, moduleID, userID).Scan(
		&assignment.ID, &assignment.ModuleID, &assignment.UserID, &assignment.RepoID,
		&assignment.StarterRevision, &assignment.Branch, &assignment.HeadSHA, &assignment.LastTestedSHA,
		&assignment.Status, &assignment.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("attackdefense: personal assignment read: %w", err)
	}
	return assignment, nil
}

// insertPersonalToken stores the hashed verifier and returns the metadata;
// the plaintext rides only the returned struct.
func (st *Store) insertPersonalToken(ctx context.Context, assignmentID, actor uuid.UUID, token string, ttl time.Duration) (*PersonalTokenIssue, error) {
	verifier := hashTokenVerifier(token)
	issued := &PersonalTokenIssue{}
	err := st.db.Pool.QueryRow(ctx, `
		INSERT INTO ad_personal_tokens (assignment_id, verifier, created_by, expires_at)
		VALUES ($1,$2,$3, NOW() + make_interval(secs => $4))
		RETURNING id, expires_at, revoked_at
	`, assignmentID, verifier, actor, ttl.Seconds()).Scan(&issued.TokenID, &issued.ExpiresAt, &issued.RevokedAt)
	if err != nil {
		return nil, fmt.Errorf("attackdefense: token insert: %w", err)
	}
	return issued, nil
}

// revokePersonalToken revokes one token owned by the caller.
func (st *Store) revokePersonalToken(ctx context.Context, tokenID, actor uuid.UUID) error {
	tag, err := st.db.Pool.Exec(ctx, `
		UPDATE ad_personal_tokens SET revoked_at = NOW()
		WHERE id = $1 AND created_by = $2 AND revoked_at IS NULL
	`, tokenID, actor)
	if err != nil {
		return fmt.Errorf("attackdefense: token revoke: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// PersonalTokenAuth resolves one presented token to its assignment scope.
func (st *Store) PersonalTokenAuth(ctx context.Context, token string) (*PersonalAssignment, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, ErrNotFound
	}
	verifier := hashTokenVerifier(token)
	assignment := &PersonalAssignment{}
	err := st.db.Pool.QueryRow(ctx, `
		SELECT a.id, a.module_id, a.user_id, a.repo_id, a.starter_revision, a.branch,
		       a.head_sha, a.last_tested_sha, a.status, a.created_at
		FROM ad_personal_tokens t
		JOIN ad_personal_assignments a ON a.id = t.assignment_id
		WHERE t.verifier = $1 AND t.revoked_at IS NULL AND t.expires_at > NOW() AND a.status = 'ACTIVE'
	`, verifier).Scan(
		&assignment.ID, &assignment.ModuleID, &assignment.UserID, &assignment.RepoID,
		&assignment.StarterRevision, &assignment.Branch, &assignment.HeadSHA, &assignment.LastTestedSHA,
		&assignment.Status, &assignment.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrForbidden
	}
	if err != nil {
		return nil, fmt.Errorf("attackdefense: token auth: %w", err)
	}
	return assignment, nil
}

// insertPersonalAttempt pins the accepted commit with idempotency. Replays
// return the original attempt with Replay=true.
func (st *Store) insertPersonalAttempt(ctx context.Context, assignment *PersonalAssignment, sha, idempotencyKey string, kind string, actor uuid.UUID) (*PersonalRunStarted, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, ErrNotFound
	}
	// Idempotent replay first.
	started := &PersonalRunStarted{IdempotencyKey: idempotencyKey, PinnedCommit: sha, Kind: kind}
	err := st.db.Pool.QueryRow(ctx, `
		SELECT id, attempt_no, kind FROM ad_run_attempts WHERE assignment_id = $1 AND idempotency_key = $2
	`, assignment.ID, idempotencyKey).Scan(&started.AttemptID, &started.AttemptNo, &started.Kind)
	if err == nil {
		started.Replay = true
		return started, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("attackdefense: attempt lookup: %w", err)
	}

	// Fresh dispatch: attempt_no = count + 1. The assignment row lock
	// serializes distinct-key racers (review Important 3); the idempotency
	// unique index handles same-key races.
	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `SELECT id FROM ad_personal_assignments WHERE id = $1 FOR UPDATE`, assignment.ID); err != nil {
		return nil, err
	}
	var attemptNo int
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(MAX(attempt_no), 0) + 1 FROM ad_run_attempts WHERE assignment_id = $1
	`, assignment.ID).Scan(&attemptNo); err != nil {
		return nil, err
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO ad_run_attempts (assignment_id, idempotency_key, expected_commit_sha, attempt_no, trigger, kind, created_by)
		VALUES ($1,$2,$3,$4,'manual',$6,$5)
		RETURNING id
	`, assignment.ID, idempotencyKey, sha, attemptNo, actor, kind).Scan(&started.AttemptID)
	if isUniqueViolationErr(err) {
		// A concurrent dispatch with the same key won: replay semantics.
		if err := tx.QueryRow(ctx, `
			SELECT id, attempt_no, kind FROM ad_run_attempts WHERE assignment_id = $1 AND idempotency_key = $2
		`, assignment.ID, idempotencyKey).Scan(&started.AttemptID, &started.AttemptNo, &started.Kind); err == nil {
			started.Replay = true
			_ = tx.Commit(ctx)
			return started, nil
		}
		return nil, fmt.Errorf("attackdefense: attempt race: %w", err)
	}
	if err != nil {
		return nil, fmt.Errorf("attackdefense: attempt insert: %w", err)
	}
	started.AttemptNo = attemptNo
	started.Replay = false
	// The authoritative head is updated by the push path, not here.
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return started, nil
}

// listPersonalAttempts lists the caller's attempts newest first.
func (st *Store) listPersonalAttempts(ctx context.Context, assignmentID uuid.UUID, limit int) ([]*PersonalRun, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, ErrNotFound
	}
	rows, err := st.db.Pool.Query(ctx, `
		SELECT id, attempt_no, expected_commit_sha, status, started_at, finished_at
		FROM ad_run_attempts WHERE assignment_id = $1
		ORDER BY created_at DESC
		LIMIT $2
	`, assignmentID, limit)
	if err != nil {
		return nil, fmt.Errorf("attackdefense: attempts list: %w", err)
	}
	defer rows.Close()
	runs := []*PersonalRun{}
	for rows.Next() {
		run := &PersonalRun{}
		var started sql.NullTime
		var finished sql.NullTime
		if err := rows.Scan(&run.AttemptID, &run.AttemptNo, &run.CommitSHA, &run.Status, &started, &finished); err != nil {
			return nil, err
		}
		if started.Valid {
			run.StartedAt = started.Time
		}
		if finished.Valid {
			run.FinishedAt = &finished.Time
		}
		runs = append(runs, run)
	}
	return runs, rows.Err()
}

var _ = authorization.Principal{}
var _ = postgres.DB{}
var _ = hex.EncodeToString

// setPersonalHead records the assignment's head SHA after provisioning.
func (st *Store) setPersonalHead(ctx context.Context, assignmentID uuid.UUID, head string) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNotFound
	}
	_, err := st.db.Pool.Exec(ctx, `UPDATE ad_personal_assignments SET head_sha = $2 WHERE id = $1`, assignmentID, head)
	return err
}

// deletePersonalAssignment removes an assignment row (compensating cleanup
// when repository provisioning failed).
func (st *Store) deletePersonalAssignment(ctx context.Context, assignmentID uuid.UUID) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNotFound
	}
	_, err := st.db.Pool.Exec(ctx, `DELETE FROM ad_personal_assignments WHERE id = $1 AND head_sha = ''`, assignmentID)
	return err
}

// personalStarterFiles resolves the module's starter allowlist. The course
// package declares starter paths; the default is the documented starter tree.
func (st *Store) personalStarterFiles(ctx context.Context, moduleID uuid.UUID) map[string][]byte {
	files := map[string][]byte{}
	var starterJSON []byte
	if err := st.db.Pool.QueryRow(ctx, `
		SELECT config->'personal'->'starter_files' FROM (
			SELECT submission_policy AS config FROM pentest_configs WHERE module_id = $1
			UNION ALL
			SELECT '{}'::jsonb
		) t LIMIT 1
	`, moduleID).Scan(&starterJSON); err == nil && len(starterJSON) > 0 {
		var starter map[string]string
		if json.Unmarshal(starterJSON, &starter) == nil {
			for path, content := range starter {
				files[path] = []byte(content)
			}
		}
	}
	return files
}

var _ = json.Marshal
