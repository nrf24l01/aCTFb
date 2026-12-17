package instances

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Stage flag verification: flags are per-stage high-entropy values sealed in
// instance_secret_values keyed by (instance, node, key). Verification runs
// against the sealed verifier; the submitted text is never stored.

// stageVerifierInput derives the verifier for one (module, subject, stage).
// The key version is recorded so a rotation invalidates only new verifiers.
func stageVerifierKey(moduleID, subjectID uuid.UUID, stageKey string) []byte {
	mac := hmac.New(sha256.New, []byte("actfb:pentest-stage-flag:v1:"+moduleID.String()+":"+subjectID.String()))
	mac.Write([]byte(stageKey))
	return mac.Sum(nil)
}

// upsertPentestStages replaces the stage definition set atomically.
func (st *store) upsertPentestStages(ctx context.Context, moduleID uuid.UUID, stages []StageDef, payload []byte) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return instanceError(CodeValidationFailed, "no database configured", 500)
	}
	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("instances: stage tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `DELETE FROM pentest_stage_defs WHERE module_id = $1`, moduleID); err != nil {
		return err
	}
	for ord, stage := range stages {
		if _, err := tx.Exec(ctx, `
			INSERT INTO pentest_stage_defs (module_id, key, title, points, flag_ref, visibility, ord)
			VALUES ($1,$2,$3,$4,$5,$6,$7)
		`, moduleID, stage.Key, stage.Title, stage.Points, stage.FlagRef, stage.Visibility, ord); err != nil {
			return err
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
func (st *store) recordStageSolve(ctx context.Context, moduleID uuid.UUID, subjectType string, subjectID uuid.UUID, flag, idempotencyKey string, actor uuid.UUID) (*StageSolve, error) {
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
		if hmac.Equal(stored, submitted[:]) {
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

// InjectStageFlag seals one generated stage flag for an instance: the stored
// hash verifies submissions and the plaintext reference is returned only to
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

