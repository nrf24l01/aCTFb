package instances

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// Pentest stage ledger: stages are unordered, independently scored
// objectives with stable keys; every flag is eligible from the start (no
// unlock graph, no per-stage infrastructure). Solves are immutable and unique
// per (module, subject, stage key) — a reset never mints a new scoring
// placement and replayed submissions never double-award.

// StageDef is one versioned stage definition.
type StageDef struct {
	Key        string `json:"key"`
	Title      string `json:"title"`
	Points     int    `json:"points"`
	FlagRef    string `json:"flagRef"`
	Visibility string `json:"visibility"`
	Ord        int    `json:"ord"`
}

// StageSolve is one immutable solve.
type StageSolve struct {
	StageKey  string    `json:"stageKey"`
	Points    int       `json:"points"`
	SolvedAt  time.Time `json:"solvedAt"`
	StageTitle string   `json:"stageTitle,omitempty"`
}

// SetStagesInput replaces the stage definition set for a module (one
// versioned snapshot; keys stay stable across title edits).
type SetStagesInput struct {
	Stages []StageDef
}

// SubmitStageFlagInput is the unified flag submission: one field, no stage
// identifier. The matching stage is identified only inside the authorized
// active assignment.
type SubmitStageFlagInput struct {
	Flag           string
	IdempotencyKey string
}

// StageProgress is the subject-filtered progress projection.
type StageProgress struct {
	Stages      []StageProgressRow `json:"stages"`
	TotalPoints int                `json:"totalPoints"`
	SolvedCount int                `json:"solvedCount"`
	// HiddenTotal is reported only when the disclosure policy allows it.
	HiddenTotal  bool `json:"-"`
	MaxTotal    int    `json:"maxTotal"`
}

// StageProgressRow is one stage in a learner-visible projection.
type StageProgressRow struct {
	Key        string `json:"key"`
	Title      string `json:"title"`
	Points     int    `json:"points"`
	Solved     bool   `json:"solved"`
	// SolvedAt is exposed only for solved stages under solved_only policy.
	SolvedAt   *time.Time `json:"solvedAt,omitempty"`
}

// stageFlagVerifier is the sealed per-subject stage flag value reference.
// The verifier is stored; the plaintext never leaves the transaction.
type stageFlagVerifier struct {
	StageKey string
	Verifier []byte
}

// SetPentestStages replaces the stage definitions (admin lane).
func (s *Service) SetPentestStages(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID, input SetStagesInput) error {
	if err := s.authorize(ctx, actor, authorization.PermissionModuleInstancesAdmin, boardID, moduleID, false); err != nil {
		return err
	}
	if len(input.Stages) == 0 || len(input.Stages) > 256 {
		return instanceError(CodeValidationFailed, "stage count must be between 1 and 256", 422)
	}
	seen := map[string]bool{}
	refs := map[string]int{}
	totalPoints := 0
	for _, stage := range input.Stages {
		if !validStageKey(stage.Key) {
			return instanceError(CodeValidationFailed, "stage key must be a lowercase slug", 422)
		}
		if seen[stage.Key] {
			return instanceError(CodeValidationFailed, "duplicate stage key "+stage.Key, 422)
		}
		seen[stage.Key] = true
		if stage.FlagRef == "" {
			return instanceError(CodeValidationFailed, "stage "+stage.Key+" needs a flag reference", 422)
		}
		refs[stage.FlagRef]++
		totalPoints += stage.Points
	}
	for ref, count := range refs {
		if count > 1 {
			return instanceError(CodeValidationFailed, "flag reference "+ref+" used by multiple stages", 422)
		}
	}
	payload, err := json.Marshal(input.Stages)
	if err != nil {
		return err
	}
	return s.store.upsertPentestStages(ctx, moduleID, input.Stages, payload)
}

// SubmitStageFlag submits one unified flag. The match happens inside the
// authorized assignment; unknown flags produce one generic rejection with no
// stage information.
func (s *Service) SubmitStageFlag(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID, input SubmitStageFlagInput) (*StageSolve, error) {
	if len(input.Flag) == 0 || len(input.Flag) > 4096 {
		return nil, instanceError(CodeValidationFailed, "flag text required", 422)
	}
	if len(input.IdempotencyKey) < 16 || len(input.IdempotencyKey) > 128 {
		return nil, instanceError(CodeValidationFailed, "idempotency key length must be 16..128", 422)
	}
	source, err := s.store.loadSource(ctx, ScopePentest, boardID, moduleID, nil)
	if err != nil {
		return nil, err
	}
	if err := s.ensureActive(source); err != nil {
		return nil, err
	}
	subjectType, subjectID, _, err := s.store.resolveSubject(ctx, boardID, source.ParticipationMode, actor.UserID)
	if err != nil {
		return nil, err
	}
	if err := s.ensureAudience(ctx, boardID, moduleID, subjectType, subjectID); err != nil {
		return nil, err
	}

	solve, err := s.store.recordStageSolve(ctx, moduleID, subjectType, subjectID, input.Flag, actor.UserID)
	if err != nil {
		return nil, err
	}
	return solve, nil
}

// PentestStageProgress returns the caller's own progress under the disclosure
// policy. Hidden stages contribute nothing to the learner payload.
func (s *Service) PentestStageProgress(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) (*StageProgress, error) {	source, err := s.store.loadSource(ctx, ScopePentest, boardID, moduleID, nil)
	if err != nil {
		return nil, err
	}
	_ = source
	subjectType, subjectID, _, err := s.store.resolveSubject(ctx, boardID, source.ParticipationMode, actor.UserID)
	if err != nil {
		return nil, err
	}
	return s.store.pentestStageProgress(ctx, moduleID, subjectType, subjectID)
}

// AdminPentestStageDefs lists the declared stage definitions for the admin
// lane. Flag references are returned; flag values never leave the config.
func (s *Service) AdminPentestStageDefs(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) ([]StageDef, error) {
	if err := s.authorizeGlobal(ctx, actor, authorization.PermissionModuleInstancesAdmin, &boardID, &moduleID); err != nil {
		return nil, err
	}
	return s.store.pentestStageDefs(ctx, moduleID)
}

// validStageKey checks the stable stage key shape (matches the DB CHECK).
func validStageKey(key string) bool {
	if key == "" || len(key) > 64 {
		return false
	}
	for i, r := range key {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' || r == '-' {
			if i == 0 && !((r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')) {
				return false
			}
			continue
		}
		return false
	}
	return true
}

var _ = fmt.Sprintf
