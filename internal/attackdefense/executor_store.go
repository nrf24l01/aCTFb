package attackdefense

import (
	"archive/tar"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// PersonalAward is one award the executor requests through the canonical
// ledger. The scorer derives points from the instructor's immutable policy —
// the learner process can never award arbitrary points.
type PersonalAward struct {
	VulnID uuid.UUID
	Kind   string
	Points int
}

// personalAttemptClaim is the claimed attempt row plus its run context.
type personalAttemptClaim struct {
	AttemptID  uuid.UUID
	AttemptNo  int
	Assignment *PersonalAssignment
	CommitSHA  string
	ModuleID   uuid.UUID
	RepoID     string
	RunID      uuid.UUID
	Kind       string
	UserID     uuid.UUID
}

// personalRunRow is the durable run row backing one attempt's awards.
type personalRunRow struct {
	ID uuid.UUID
}

// claimPersonalAttempt claims one QUEUED attempt (FOR UPDATE SKIP LOCKED so
// concurrent workers never process the same attempt) and creates the durable
// run row the awards reference.
func (st *Store) claimPersonalAttempt(ctx context.Context) (*personalAttemptClaim, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, ErrNotFound
	}
	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var attemptID uuid.UUID
	var assignmentID uuid.UUID
	var attemptNo int
	var commitSHA string
	var attemptKind string
	err = tx.QueryRow(ctx, `
		SELECT id, assignment_id, expected_commit_sha, attempt_no, kind
		FROM ad_run_attempts
		WHERE status = 'QUEUED' AND trigger = 'manual'
		ORDER BY created_at
		LIMIT 1
		FOR UPDATE SKIP LOCKED
	`).Scan(&attemptID, &assignmentID, &commitSHA, &attemptNo, &attemptKind)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `
		UPDATE ad_run_attempts SET status = 'RUNNING', started_at = NOW() WHERE id = $1 AND started_at IS NULL
	`, attemptID); err != nil {
		return nil, err
	}

	var moduleID uuid.UUID
	var repoID string
	if err := tx.QueryRow(ctx, `
		SELECT module_id, repo_id FROM ad_personal_assignments WHERE id = $1
	`, assignmentID).Scan(&moduleID, &repoID); err != nil {
		return nil, err
	}

	// The durable run row backs the awards (ad_awards.run_id is NOT NULL).
	// It is created inside the same transaction so exactly one run exists per
	// processed attempt; the legacy ad_runs_logical_uq stays unused by
	// personal runs (unique on the attempt idempotency key instead).
	var userID uuid.UUID
	if err := tx.QueryRow(ctx, `SELECT user_id FROM ad_personal_assignments WHERE id = $1`, assignmentID).Scan(&userID); err != nil {
		return nil, err
	}
	runID := uuid.New()
	if _, err := tx.Exec(ctx, `
		INSERT INTO ad_runs (id, module_id, personal_attempt_id, subject_type, subject_id,
			kind, commit_sha, status, requested_by, provider_delivery_id)
		VALUES ($1,$2,$3,'USER',$4,$7,$5,'RUNNING',$6,$8)
	`, runID, moduleID, attemptID, userID, commitSHA, userID, attemptKind, "personal-"+attemptID.String()); err != nil {
		return nil, fmt.Errorf("attackdefense: personal run row: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &personalAttemptClaim{
		AttemptID:  attemptID,
		AttemptNo:  attemptNo,
		CommitSHA:  commitSHA,
		ModuleID:   moduleID,
		RepoID:     repoID,
		RunID:      runID,
		Kind:       attemptKind,
		UserID:     userID,
		Assignment: &PersonalAssignment{ID: assignmentID, ModuleID: moduleID, RepoID: repoID, UserID: userID},
	}, nil
}

// recordPersonalAwards inserts awards idempotently and marks the attempt's
// result. Awards derive from the instructor's policy; the learner process
// cannot award arbitrary points.
func (st *Store) recordPersonalAwards(ctx context.Context, claim *personalAttemptClaim, awards []PersonalAward) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNotFound
	}
	for _, award := range awards {
		if _, err := st.db.Pool.Exec(ctx, `
			INSERT INTO ad_awards (module_id, subject_type, subject_id, vulnerability_id, kind, points, run_id)
			VALUES ($1,'USER',$2,$3,$4,$5,$6)
			ON CONFLICT (subject_type, subject_id, vulnerability_id, kind) DO NOTHING
		`, claim.ModuleID, claim.UserID, award.VulnID, award.Kind, award.Points, claim.runID()); err != nil {
			return fmt.Errorf("attackdefense: personal award: %w", err)
		}
	}
	return nil
}

// sealPersonalAttempt finishes the attempt with a status, a learner-visible
// result, and an instructor-only diagnostic for infrastructure failures.
func (st *Store) sealPersonalAttempt(ctx context.Context, claim *personalAttemptClaim, status string, result *SafePersonalResult, checkerLogs []string, infraErr error) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNotFound
	}
	// Learner-visible group results ride the attempt status; per-vulnerability
	// rows in ad_run_results are keyed by the checker's declared objectives.
	for _, vuln := range resultGroupVulns(result) {
		if _, err := st.db.Pool.Exec(ctx, `
			INSERT INTO ad_run_results (run_id, vulnerability_id, status)
			VALUES ($1,$2,$3)
			ON CONFLICT (run_id, vulnerability_id) DO NOTHING
		`, claim.runID(), vuln.ID, mapRunStatus(status)); err != nil {
			return err
		}
	}
	// Persist the checker's sanitized logs for instructor diagnostics on both
	// verdict outcomes and infrastructure failures.
	if len(checkerLogs) > 0 {
		if err := st.appendLogs(ctx, claim.runID(), checkerLogs); err != nil {
			return err
		}
	}
	tag, err := st.db.Pool.Exec(ctx, `
		UPDATE ad_run_attempts SET status = $2, run_id = $3, finished_at = NOW()
		WHERE id = $1 AND status = 'RUNNING'
	`, claim.AttemptID, status, claim.RunID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		// Another worker sealed it: replay semantics.
		return nil
	}
	if infraErr != nil {
		auditPayload, _ := json.Marshal(map[string]any{
			"attemptId": claim.AttemptID,
			"diagnostic": sanitizeDiagnostic(infraErr),
		})
		_, _ = st.db.Pool.Exec(ctx, `
			INSERT INTO audit_events (actor_user_id, action, resource_type, resource_id, details)
			VALUES (NULL, 'ad.personal.run.infra', 'ad_run_attempts', $1, $2::jsonb)
		`, claim.AttemptID, auditPayload)
	}
	return nil
}

// appendLogs persists sanitized checker log lines outside a verdict
// transaction (personal attempts seal outside ApplyVerdict).
func (st *Store) appendLogs(ctx context.Context, runID uuid.UUID, lines []string) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNotFound
	}
	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := appendLogsTx(ctx, tx, runID, lines); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// resultGroupVulns is a placeholder projection: the executor's group-level
// result maps onto per-vulnerability rows by the declared objectives.
func resultGroupVulns(result *SafePersonalResult) []struct{ ID uuid.UUID } {
	return nil
}

// mapRunStatus maps the attempt status onto the ad_run_results vocabulary.
func mapRunStatus(status string) string {
	if status == "PASSED" {
		return "PASSED"
	}
	return "FAILED"
}

// sanitizeDiagnostic reduces an infrastructure error to a bounded safe
// summary for the audit trail.
func sanitizeDiagnostic(err error) string {
	message := err.Error()
	if len(message) > 300 {
		message = message[:300]
	}
	return message
}

// runID returns the durable run row id backing this attempt's awards. The
// row is created at claim time (see claimPersonalAttempt) and stored on the
// claim.
func (c *personalAttemptClaim) runID() uuid.UUID {
	if c == nil {
		return uuid.Nil
	}
	return c.RunID
}

// personalSuiteVulnerabilities returns the module's declared objectives for
// the checker request.
func (st *Store) personalSuiteVulnerabilities(ctx context.Context, moduleID uuid.UUID) ([]CheckerVulnerability, error) {
	rows, err := st.db.Pool.Query(ctx, `
		SELECT id, key, exploit_points, patch_points, exploit_test_selector, patch_test_selector
		FROM ad_vulnerabilities WHERE module_id = $1
	`, moduleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	vulns := []CheckerVulnerability{}
	for rows.Next() {
		var id uuid.UUID
		var key string
		var exploit, patch int
		var exploitSel, patchSel string
		if err := rows.Scan(&id, &key, &exploit, &patch, &exploitSel, &patchSel); err != nil {
			return nil, err
		}
		vulns = append(vulns, CheckerVulnerability{
			ID: id, Key: key, ExploitPoints: exploit, PatchPoints: patch,
			ExploitSelector: exploitSel, PatchSelector: patchSel,
		})
	}
	return vulns, rows.Err()
}

// CheckerVulnerability additions: ID plus points (the executor's scorer needs
// the instructor policy).
var _ = strings.TrimSpace
var _ = io.Discard
var _ = time.Now

func osMkdirTemp() (string, error) { return os.MkdirTemp("", "actfb-checkout-") }
func osRemoveAll(path string)     { _ = os.RemoveAll(path) }

// gitCommand builds one git invocation against a bare repository with a
// fixed argv and the sanitized environment.
func gitCommand(ctx context.Context, repoDir string, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(ctx, "git", append([]string{"--git-dir=" + repoDir}, args...)...)
	cmd.Dir = repoDir
	cmd.Env = gitSanitizedEnv()
	return cmd
}

// extractTarTo unpacks a tar stream into dest (created fresh, 0700) with the
// same sanitization the AD fetcher uses: regular files only, no traversal, no
// symlinks or devices, bounded paths.
func extractTarTo(dest string, r io.Reader) (int, error) {
	if err := os.MkdirAll(dest, 0o700); err != nil {
		return 0, err
	}
	entries := 0
	tr := tar.NewReader(r)
	for {
		header, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return entries, fmt.Errorf("attackdefense: checkout tar: %w", err)
		}
		name := header.Name
		if strings.HasPrefix(name, "/") || strings.Contains(name, "..") || strings.Contains(name, "\\") {
			return entries, fmt.Errorf("attackdefense: checkout entry %q is unsafe", name)
		}
		if header.Typeflag != tar.TypeReg {
			continue // directories implied by file paths; no symlinks/devices
		}
		entries++
		target := filepath.Join(dest, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return entries, err
		}
		// Preserve the archive's read/execute semantics: the checker container
		// reads the checkout as an unprivileged user, so files must stay
		// world-readable (and executable when committed as such). Dangerous
		// bits (setuid/setgid/sticky, group+world write) are stripped.
		mode := os.FileMode(0o644)
		if header.Mode&0o100 != 0 {
			mode = 0o755
		}
		file, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
		if err != nil {
			return entries, err
		}
		if _, err := io.Copy(file, io.LimitReader(tr, 8<<20)); err != nil {
			file.Close()
			return entries, err
		}
		file.Close()
	}
	return entries, nil
}

func gitSanitizedEnv() []string {
	return []string{
		"PATH=/usr/bin:/bin:/usr/local/bin",
		"HOME=/tmp",
		"GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_CONFIG_SYSTEM=/dev/null",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_CONFIG_NOSYSTEM=1",
		"LC_ALL=C",
	}
}

// hasQueuedPersonalAttempt reports whether any QUEUED manual attempt exists.
func (st *Store) hasQueuedPersonalAttempt(ctx context.Context) (bool, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return false, ErrNotFound
	}
	var exists bool
	err := st.db.Pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM ad_run_attempts WHERE status = 'QUEUED' AND trigger = 'manual'
		)
	`).Scan(&exists)
	return exists, err
}
