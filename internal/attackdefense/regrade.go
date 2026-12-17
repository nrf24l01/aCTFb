package attackdefense

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// RegradeScope selects what a regrade corrects. CorrectedPoints maps a
// vulnerability key to its corrected EXPLOIT (or PATCH) points; only keys
// present in the module are considered.
type RegradeScope struct {
	// CorrectedPoints maps vulnerability key → corrected points.
	CorrectedPoints map[string]int `json:"correctedPoints,omitempty"`
	// Kind selects which award kind the corrections apply to (default EXPLOIT).
	Kind string `json:"kind,omitempty"`
}

// RegradeDelta is one subject's before/after projection.
type RegradeDelta struct {
	SubjectType string    `json:"subjectType"`
	SubjectID   uuid.UUID `json:"subjectId"`
	AwardID     uuid.UUID `json:"awardId"`
	VulnKey     string    `json:"vulnKey"`
	OldPoints   int       `json:"oldPoints"`
	NewPoints   int       `json:"newPoints"`
}

// RegradePreview is the dry-run result: deltas without any award change.
type RegradePreview struct {
	ModuleID uuid.UUID      `json:"moduleId"`
	Deltas   []RegradeDelta `json:"deltas"`
	// Unchanged counts awards already at the corrected value.
	Unchanged int `json:"unchanged"`
	// Stale lists awards whose vulnerability key is unknown to the scope.
	Stale []string `json:"stale,omitempty"`
}

// RegradeBatch is one audited batch (PREVIEW → APPLIED → REVERSED).
type RegradeBatch struct {
	ID          uuid.UUID  `json:"id"`
	ModuleID    uuid.UUID  `json:"moduleId"`
	Status      string     `json:"status"`
	Reason      string     `json:"reason"`
	CreatedBy   uuid.UUID  `json:"createdBy"`
	CreatedAt   time.Time  `json:"createdAt"`
	AppliedAt   *time.Time `json:"appliedAt,omitempty"`
	ReversedAt  *time.Time `json:"reversedAt,omitempty"`
	Scope       RegradeScope `json:"scope"`
}

// PreviewRegrade computes the score deltas a scope would produce without
// touching any award. Staff-only.
func (s *Service) PreviewRegrade(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID, scope RegradeScope, batchID *uuid.UUID) (*RegradePreview, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	if err := s.requireRegradeAccess(ctx, actor, moduleID); err != nil {
		return nil, err
	}
	deltas, unchanged, stale, err := s.computeRegradeDeltas(ctx, moduleID, scope)
	if err != nil {
		return nil, err
	}
	return &RegradePreview{
		ModuleID:  moduleID,
		Deltas:    deltas,
		Unchanged: unchanged,
		Stale:     stale,
	}, nil
}

// ApplyRegrade commits the deltas as one audited batch. The same module +
// scope replays onto the existing batch (idempotent, never a second delta).
func (s *Service) ApplyRegrade(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID, scope RegradeScope, reason string, batchID *uuid.UUID) (*RegradeBatch, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	if err := s.requireRegradeAccess(ctx, actor, moduleID); err != nil {
		return nil, err
	}
	if regradeReasonEmpty(reason) {
		return nil, fmt.Errorf("%w: a regrade reason is required", ErrValidation)
	}
	// Replay: an existing APPLIED batch with the same module+scope returns as-is.
	if batchID != nil {
		existing, err := s.store.regradeBatch(ctx, *batchID)
		if err != nil {
			return nil, err
		}
		if existing.ModuleID != moduleID {
			return nil, ErrForbidden
		}
		if existing.Status == "APPLIED" {
			return existing, nil
		}
		if existing.Status == "REVERSED" {
			return nil, fmt.Errorf("%w: batch %s was reversed; apply a new regrade instead", ErrValidation, existing.ID)
		}
	}
	deltas, _, stale, err := s.computeRegradeDeltas(ctx, moduleID, scope)
	if err != nil {
		return nil, err
	}
	if len(stale) > 0 {
		return nil, fmt.Errorf("%w: scope names unknown vulnerabilities %v", ErrValidation, stale)
	}
	batch, err := s.store.applyRegradeBatch(ctx, actor.UserID, moduleID, scope, reason, deltas)
	if err != nil {
		return nil, err
	}
	return batch, nil
}

// ReverseRegrade compensates one applied batch back to the prior points, with
// an audited reason. The compensating revision is a new audit record; the
// original batch is never rewritten.
func (s *Service) ReverseRegrade(ctx context.Context, actor authorization.Principal, batchID uuid.UUID, reason string) error {
	if actor.UserID == uuid.Nil {
		return ErrUnauthorized
	}
	if regradeReasonEmpty(reason) {
		return fmt.Errorf("%w: a reversal reason is required", ErrValidation)
	}
	batch, err := s.store.regradeBatch(ctx, batchID)
	if err != nil {
		return err
	}
	if err := s.requireRegradeAccess(ctx, actor, batch.ModuleID); err != nil {
		return err
	}
	if batch.Status != "APPLIED" {
		return fmt.Errorf("%w: batch %s is %s, only APPLIED batches reverse", ErrValidation, batch.ID, batch.Status)
	}
	return s.store.reverseRegradeBatch(ctx, actor.UserID, batch, reason)
}

// requireRegradeAccess checks the actor manages this module (staff gate),
// resolved through the same module context the other admin lanes use.
func (s *Service) requireRegradeAccess(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID) error {
	var boardID uuid.UUID
	if err := s.db.Pool.QueryRow(ctx, `SELECT board_id FROM modules WHERE id = $1`, moduleID).Scan(&boardID); err != nil {
		return ErrNotFound
	}
	module, err := s.store.moduleContext(ctx, s.db.Pool, boardID, moduleID, false)
	if err != nil {
		return err
	}
	return s.authorize(ctx, actor, authorization.PermissionModuleTasksManage, s.moduleScope(module))
}

// computeRegradeDeltas projects the deltas a scope produces over the module's
// current awards.
func (s *Service) computeRegradeDeltas(ctx context.Context, moduleID uuid.UUID, scope RegradeScope) ([]RegradeDelta, int, []string, error) {
	kind := scope.Kind
	if kind == "" {
		kind = "EXPLOIT"
	}
	if kind != "EXPLOIT" && kind != "PATCH" {
		return nil, 0, nil, fmt.Errorf("%w: kind %q is not an award kind", ErrValidation, kind)
	}
	// Resolve the scope keys to vulnerabilities.
	vulns, err := s.store.vulnerabilityIDsByKeys(ctx, moduleID, scope.CorrectedPoints)
	if err != nil {
		return nil, 0, nil, err
	}
	var stale []string
	for key := range scope.CorrectedPoints {
		if _, ok := vulns[key]; !ok {
			stale = append(stale, key)
		}
	}
	if len(stale) > 0 {
		return nil, 0, stale, nil
	}
	return s.store.regradeDeltas(ctx, moduleID, kind, scope.CorrectedPoints, vulns)
}

// regradeReasonEmpty reports an empty/whitespace reason.
func regradeReasonEmpty(reason string) bool {
	for _, r := range reason {
		if r != ' ' && r != '\t' && r != '\n' && r != '\r' {
			return false
		}
	}
	return true
}

var errRegradeNotFound = errors.New("attackdefense: regrade batch not found")

// GetRegrade returns one batch (staff-only, module-scoped).
func (s *Service) GetRegrade(ctx context.Context, actor authorization.Principal, id uuid.UUID) (*RegradeBatch, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	batch, err := s.store.regradeBatch(ctx, id)
	if err != nil {
		return nil, err
	}
	if err := s.requireRegradeAccess(ctx, actor, batch.ModuleID); err != nil {
		return nil, err
	}
	return batch, nil
}
