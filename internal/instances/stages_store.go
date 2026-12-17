package instances

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Stage flag verification: flags are per-stage high-entropy values sealed in
// the per-instance stage secret table keyed by (instance, <stage>#hash).
// Verification hashes the submitted text inside the transaction and compares
// digests; the submitted text itself is never stored or logged.

// upsertPentestStages replaces the stage definition set atomically. Stable
// keys are upserted so recorded solves survive title edits and reordering;
// removing a stage that already has solves is refused (the FK is RESTRICT),
// because solve history is immutable scoring evidence.
func (st *store) upsertPentestStages(ctx context.Context, moduleID uuid.UUID, stages []StageDef, payload []byte) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return instanceError(CodeValidationFailed, "no database configured", 500)
	}
	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("instances: stage tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Lock the module's defs for the replace window so concurrent edits
	// serialize on the same row set.
	if _, err := tx.Exec(ctx, `SELECT 1 FROM pentest_stage_defs WHERE module_id = $1 FOR UPDATE`, moduleID); err != nil {
		return err
	}
	for ord, stage := range stages {
		if _, err := tx.Exec(ctx, `
			INSERT INTO pentest_stage_defs (module_id, key, title, points, flag_ref, visibility, ord)
			VALUES ($1,$2,$3,$4,$5,$6,$7)
			ON CONFLICT (module_id, key) DO UPDATE
			SET title = EXCLUDED.title, points = EXCLUDED.points, flag_ref = EXCLUDED.flag_ref,
			    visibility = EXCLUDED.visibility, ord = EXCLUDED.ord
		`, moduleID, stage.Key, stage.Title, stage.Points, stage.FlagRef, stage.Visibility, ord); err != nil {
			return err
		}
	}
	// Remove only the definitions that are no longer declared. A stage with
	// recorded solves is protected by the RESTRICT FK and must be superseded
	// by the instructor instead of silently erased.
	declared := map[string]bool{}
	for _, stage := range stages {
		declared[stage.Key] = true
	}
	rows, err := tx.Query(ctx, `SELECT key FROM pentest_stage_defs WHERE module_id = $1`, moduleID)
	if err != nil {
		return err
	}
	var removed []string
	for rows.Next() {
		key := ""
		if scanErr := rows.Scan(&key); scanErr != nil {
			rows.Close()
			return scanErr
		}
		if !declared[key] {
			removed = append(removed, key)
		}
	}
	rows.Close()
	if rowsErr := rows.Err(); rowsErr != nil {
		return rowsErr
	}
	for _, key := range removed {
		if _, delErr := tx.Exec(ctx, `DELETE FROM pentest_stage_defs WHERE module_id = $1 AND key = $2`, moduleID, key); delErr != nil {
			var pgErr *pgconn.PgError
			if errors.As(delErr, &pgErr) && (pgErr.Code == "23503" || pgErr.Code == "23001") {
				return instanceError(CodeValidationFailed, "stage "+key+" has recorded solves and cannot be removed", 409)
			}
			return delErr
		}
	}
	// The definition snapshot rides the module config for auditability. The
	// configs row already exists for an active pentest module; only update.
	if _, err := tx.Exec(ctx, `
		UPDATE pentest_configs SET submission_policy = submission_policy || $2::jsonb, updated_at = NOW()
		WHERE module_id = $1
	`, moduleID, payload); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// recordStageSolve matches one submitted flag against every stage verifier of
// the module and records the immutable solve. Concurrent submissions of the
// same flag serialize on the unique (module, subject, stage) index: the first
// wins, replays return the original solve without a second award.
func (st *store) recordStageSolve(ctx context.Context, moduleID uuid.UUID, subjectType string, subjectID uuid.UUID, flag string, actor uuid.UUID) (*StageSolve, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, instanceError(CodeValidationFailed, "no database configured", 500)
	}
	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("instances: flag tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Lock the stage definitions for the match window.
	rows, err := tx.Query(ctx, `
		SELECT key, title, points, visibility, flag_ref FROM pentest_stage_defs
		WHERE module_id = $1 ORDER BY ord FOR UPDATE
	`, moduleID)
	if err != nil {
		return nil, err
	}
	type stageRow struct {
		key, title, visibility, flagRef string
		points                          int
	}
	stages := []stageRow{}
	for rows.Next() {
		row := stageRow{}
		if err := rows.Scan(&row.key, &row.title, &row.points, &row.visibility, &row.flagRef); err != nil {
			rows.Close()
			return nil, err
		}
		stages = append(stages, row)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(stages) == 0 {
		return nil, instanceError(CodeValidationFailed, "this module has no stage objectives", 422)
	}

	// Resolve the subject's live lab instance: the flag verifiers are sealed
	// per instance so a reset stabilizes the value for the assignment.
	instanceID, err := st.pentestEnvironmentInstance(ctx, moduleID, subjectType, subjectID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, instanceError(CodeValidationFailed, "start the lab before submitting flags", 422)
		}
		return nil, err
	}

	matched := ""
	matchedPoints := 0
	for _, stage := range stages {
		// The stored value is sha256(flagValue) under <stage>#hash; the
		// submitted text is hashed the same way inside this transaction and
		// never persisted.
		submitted := sha256.Sum256([]byte(flag))
		stored, err := st.stageSecret(ctx, instanceID, stage.key+"#hash")
		if err != nil {
			continue
		}
		if bytesEqual(stored, submitted[:]) {
			matched = stage.key
			matchedPoints = stage.points
			break
		}
	}
	if matched == "" {
		// One generic rejection: no stage information leaks.
		return nil, instanceError(CodeFlagRejected, "flag rejected", 422)
	}

	solve := &StageSolve{StageKey: matched, Points: matchedPoints}
	err = tx.QueryRow(ctx, `
		INSERT INTO pentest_solves (module_id, subject_type, subject_id, stage_key, points)
		VALUES ($1,$2,$3,$4,$5)
		ON CONFLICT (module_id, subject_type, subject_id, stage_key) DO NOTHING
		RETURNING solved_at
	`, moduleID, subjectType, subjectID, matched, matchedPoints).Scan(&solve.SolvedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		// Replay: return the original solve without a second award.
		existing := &StageSolve{StageKey: matched, Points: matchedPoints}
		if err := tx.QueryRow(ctx, `
			SELECT solved_at FROM pentest_solves
			WHERE module_id = $1 AND subject_type = $2 AND subject_id = $3 AND stage_key = $4
		`, moduleID, subjectType, subjectID, matched).Scan(&existing.SolvedAt); err != nil {
			return nil, err
		}
		_ = tx.Commit(ctx)
		return existing, nil
	}
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return solve, nil
}

// stageSecret reads one sealed stage value.
func (st *store) stageSecret(ctx context.Context, instanceID uuid.UUID, key string) ([]byte, error) {
	var value []byte
	err := st.db.Pool.QueryRow(ctx, `
		SELECT value_hash FROM pentest_stage_secrets WHERE instance_id = $1 AND key = $2
	`, instanceID, key).Scan(&value)
	if err != nil {
		return nil, err
	}
	return value, nil
}

// pentestStageProgress projects the caller's own progress under the stage
// visibility policy. Hidden rows carry no title or points; hidden totals are
// reported as an unknown maximum to the learner surface.
func (st *store) pentestStageProgress(ctx context.Context, moduleID uuid.UUID, subjectType string, subjectID uuid.UUID) (*StageProgress, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, instanceError(CodeValidationFailed, "no database configured", 500)
	}
	rows, err := st.db.Pool.Query(ctx, `
		SELECT d.key, d.title, d.points, d.visibility, s.solved_at
		FROM pentest_stage_defs d
		LEFT JOIN pentest_solves s
		  ON s.module_id = d.module_id AND s.stage_key = d.key
		 AND s.subject_type = $2 AND s.subject_id = $3
		WHERE d.module_id = $1
		ORDER BY d.ord
	`, moduleID, subjectType, subjectID)
	if err != nil {
		return nil, fmt.Errorf("instances: stage progress: %w", err)
	}
	defer rows.Close()

	progress := &StageProgress{Stages: []StageProgressRow{}}
	for rows.Next() {
		row := StageProgressRow{}
		var title, visibility string
		var points int
		var solvedAt *time.Time
		if err := rows.Scan(&row.Key, &title, &points, &visibility, &solvedAt); err != nil {
			return nil, err
		}
		row.Solved = solvedAt != nil
		switch visibility {
		case "visible":
			row.Title = title
			row.Points = points
		case "solved_only":
			if row.Solved {
				row.Title = title
				row.Points = points
				row.SolvedAt = solvedAt
			} else {
				row.Title = ""
				row.Points = 0
			}
		case "hidden":
			row.Title = ""
			row.Points = 0
			progress.HiddenTotal = true
		}
		if row.Solved {
			progress.SolvedCount++
			progress.TotalPoints += row.Points
		}
		if visibility != "hidden" {
			progress.MaxTotal += points
		}
		progress.Stages = append(progress.Stages, row)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return progress, nil
}

// pentestStageDefs returns the module's declared stage objectives.
func (st *store) pentestStageDefs(ctx context.Context, moduleID uuid.UUID) ([]StageDef, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, instanceError(CodeValidationFailed, "no database configured", 500)
	}
	rows, err := st.db.Pool.Query(ctx, `
		SELECT key, title, points, flag_ref, visibility, ord FROM pentest_stage_defs
		WHERE module_id = $1 ORDER BY ord
	`, moduleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	stages := []StageDef{}
	for rows.Next() {
		stage := StageDef{}
		if err := rows.Scan(&stage.Key, &stage.Title, &stage.Points, &stage.FlagRef, &stage.Visibility, &stage.Ord); err != nil {
			return nil, err
		}
		stages = append(stages, stage)
	}
	return stages, rows.Err()
}

// stageFlagValue resolves one stage flag reference to its configured value
// from the module's submission policy (`stage_flags` map). The plaintext is
// admin-configured, module-scoped, and never exposed through any
// participant-facing read.
func (st *store) stageFlagValue(ctx context.Context, moduleID uuid.UUID, flagRef string) (string, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return "", instanceError(CodeValidationFailed, "no database configured", 500)
	}
	var payload []byte
	if err := st.db.Pool.QueryRow(ctx, `
		SELECT submission_policy->'stage_flags'->>$2 FROM pentest_configs WHERE module_id = $1
	`, moduleID, flagRef).Scan(&payload); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", nil
		}
		return "", err
	}
	return string(payload), nil
}

// InjectStageFlag seals one generated stage flag for an instance: the stored// hash verifies submissions and the plaintext reference is returned only to
// the trusted provisioning path.
func (st *store) InjectStageFlag(ctx context.Context, instanceID uuid.UUID, stageKey string, flagValue string) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return instanceError(CodeValidationFailed, "no database configured", 500)
	}
	sum := sha256.Sum256([]byte(flagValue))
	if _, err := st.db.Pool.Exec(ctx, `
		INSERT INTO pentest_stage_secrets (instance_id, key, value_hash)
		VALUES ($1,$2,$3)
		ON CONFLICT (instance_id, key) DO UPDATE SET value_hash = EXCLUDED.value_hash
	`, instanceID, stageKey+"#hash", sum[:]); err != nil {
		return fmt.Errorf("instances: stage secret: %w", err)
	}
	return nil
}


// bytesEqual compares two digests in constant time.
func bytesEqual(a, b []byte) bool {
	if len(a) != len(b) {
		return false
	}
	var diff byte
	for i := range a {
		diff |= a[i] ^ b[i]
	}
	return diff == 0
}
