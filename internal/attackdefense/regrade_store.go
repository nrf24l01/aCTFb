package attackdefense

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// vulnerabilityIDsByKeys resolves vulnerability keys to ids; unknown keys are
// simply absent from the result.
func (st *Store) vulnerabilityIDsByKeys(ctx context.Context, moduleID uuid.UUID, keys map[string]int) (map[string]uuid.UUID, error) {
	out := map[string]uuid.UUID{}
	if len(keys) == 0 {
		return out, nil
	}
	rows, err := st.db.Pool.Query(ctx, `
		SELECT key, id FROM ad_vulnerabilities WHERE module_id = $1
	`, moduleID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var id uuid.UUID
		if err := rows.Scan(&key, &id); err != nil {
			return nil, err
		}
		if _, wanted := keys[key]; wanted {
			out[key] = id
		}
	}
	return out, rows.Err()
}

// regradeDeltas projects old→new points for every affected award.
func (st *Store) regradeDeltas(ctx context.Context, moduleID uuid.UUID, kind string, corrected map[string]int, vulns map[string]uuid.UUID) ([]RegradeDelta, int, []string, error) {
	rows, err := st.db.Pool.Query(ctx, `
		SELECT a.id, a.subject_type, a.subject_id, v.key, a.points
		FROM ad_awards a
		JOIN ad_vulnerabilities v ON v.id = a.vulnerability_id
		WHERE a.module_id = $1 AND a.kind = $2
		ORDER BY a.subject_id, v.key
	`, moduleID, kind)
	if err != nil {
		return nil, 0, nil, err
	}
	defer rows.Close()
	deltas := []RegradeDelta{}
	unchanged := 0
	for rows.Next() {
		delta := RegradeDelta{SubjectType: "USER"}
		if err := rows.Scan(&delta.AwardID, &delta.SubjectType, &delta.SubjectID, &delta.VulnKey, &delta.OldPoints); err != nil {
			return nil, 0, nil, err
		}
		correctedPoints, inScope := corrected[delta.VulnKey]
		if !inScope {
			continue
		}
		delta.NewPoints = correctedPoints
		if delta.OldPoints == delta.NewPoints {
			unchanged++
			continue
		}
		deltas = append(deltas, delta)
	}
	return deltas, unchanged, nil, rows.Err()
}

// applyRegradeBatch applies the deltas in one transaction and records the
// batch with its scope and reason.
func (st *Store) applyRegradeBatch(ctx context.Context, actor, moduleID uuid.UUID, scope RegradeScope, reason string, deltas []RegradeDelta) (*RegradeBatch, error) {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return nil, ErrNotFound
	}
	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	scopeRaw, _ := json.Marshal(scope)
	batch := &RegradeBatch{
		ModuleID: moduleID, Status: "APPLIED", Reason: reason,
		CreatedBy: actor, Scope: scope,
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO ad_regrade_batches (module_id, created_by, status, reason, scope, applied_at)
		VALUES ($1,$2,'APPLIED',$3,$4::jsonb,NOW())
		RETURNING id, module_id, status, reason, created_by, created_at, applied_at
	`, moduleID, actor, reason, scopeRaw).Scan(
		&batch.ID, &batch.ModuleID, &batch.Status, &batch.Reason, &batch.CreatedBy, &batch.CreatedAt, &batch.AppliedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("attackdefense: regrade batch insert: %w", err)
	}
	for _, delta := range deltas {
		if _, err := tx.Exec(ctx, `
			UPDATE ad_awards SET points = $3 WHERE id = $1 AND points = $2
		`, delta.AwardID, delta.OldPoints, delta.NewPoints); err != nil {
			return nil, fmt.Errorf("attackdefense: regrade apply: %w", err)
		}
	}
	// Audit the batch with the per-award deltas (before/after references).
	auditPayload, _ := json.Marshal(map[string]any{
		"batchId": batch.ID,
		"deltas":  deltas,
		"reason":  reason,
	})
	if _, err := tx.Exec(ctx, `
		INSERT INTO audit_events (actor_user_id, action, resource_type, resource_id, details)
		VALUES ($1, 'ad.regrade.apply', 'ad_regrade_batch', $2, $3::jsonb)
	`, actor, batch.ID, auditPayload); err != nil {
		return nil, fmt.Errorf("attackdefense: regrade audit: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return batch, nil
}

// reverseRegradeBatch compensates one applied batch: every delta is restored
// to its recorded old points, audited as a separate compensating revision.
func (st *Store) reverseRegradeBatch(ctx context.Context, actor uuid.UUID, batch *RegradeBatch, reason string) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNotFound
	}
	// The applied deltas were recorded in the batch audit trail; recover them
	// from the apply audit event so reversal is exact even after restarts.
	var details []byte
	err := st.db.Pool.QueryRow(ctx, `
		SELECT details FROM audit_events
		WHERE action = 'ad.regrade.apply' AND resource_id = $1
		ORDER BY created_at DESC LIMIT 1
	`, batch.ID).Scan(&details)
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("%w: no audit trail for batch %s", ErrNotFound, batch.ID)
	}
	if err != nil {
		return err
	}
	var payload struct {
		Deltas []RegradeDelta `json:"deltas"`
	}
	if err := json.Unmarshal(details, &payload); err != nil {
		return fmt.Errorf("attackdefense: regrade audit decode: %w", err)
	}

	tx, err := st.db.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for _, delta := range payload.Deltas {
		tag, err := tx.Exec(ctx, `
			UPDATE ad_awards SET points = $3 WHERE id = $1 AND points = $2
		`, delta.AwardID, delta.NewPoints, delta.OldPoints)
		if err != nil {
			return fmt.Errorf("attackdefense: regrade reverse: %w", err)
		}
		// Fail-loud: a later batch may have re-corrected this award, in which
		// case a silent no-op would misrepresent the reversal as complete.
		if tag.RowsAffected() == 0 {
			return fmt.Errorf("%w: award %s no longer holds the batched points %d; a later regrade overlaps this batch", ErrValidation, delta.AwardID, delta.NewPoints)
		}
	}
	if _, err := tx.Exec(ctx, `
		UPDATE ad_regrade_batches SET status = 'REVERSED', reversed_at = NOW() WHERE id = $1 AND status = 'APPLIED'
	`, batch.ID); err != nil {
		return err
	}
	auditPayload, _ := json.Marshal(map[string]any{
		"batchId": batch.ID,
		"deltas":  payload.Deltas,
		"reason":  reason,
	})
	if _, err := tx.Exec(ctx, `
		INSERT INTO audit_events (actor_user_id, action, resource_type, resource_id, details)
		VALUES ($1, 'ad.regrade.reverse', 'ad_regrade_batch', $2, $3::jsonb)
	`, actor, batch.ID, auditPayload); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// regradeBatch loads one batch.
func (st *Store) regradeBatch(ctx context.Context, id uuid.UUID) (*RegradeBatch, error) {
	batch := &RegradeBatch{}
	var scope []byte
	err := st.db.Pool.QueryRow(ctx, `
		SELECT id, module_id, status, reason, created_by, created_at, applied_at, reversed_at, scope
		FROM ad_regrade_batches WHERE id = $1
	`, id).Scan(
		&batch.ID, &batch.ModuleID, &batch.Status, &batch.Reason, &batch.CreatedBy,
		&batch.CreatedAt, &batch.AppliedAt, &batch.ReversedAt, &scope,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, errRegradeNotFound
	}
	if err != nil {
		return nil, err
	}
	if len(scope) > 0 {
		_ = json.Unmarshal(scope, &batch.Scope)
	}
	return batch, nil
}
