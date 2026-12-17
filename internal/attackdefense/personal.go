package attackdefense

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// Personal A+D: one private repository per (module, user). Push never
// dispatches anything; runs happen only through the manual route bound to the
// exact commit the participant saw, with idempotency and attempt versioning.

// repoIDPattern guards the opaque repository identifier.
var repoIDPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{1,127}$`)

// PersonalAssignment is one private learner repository.
type PersonalAssignment struct {
	ID              uuid.UUID `json:"id"`
	ModuleID        uuid.UUID `json:"moduleId"`
	UserID          uuid.UUID `json:"userId"`
	RepoID          string    `json:"repoId"`
	StarterRevision string    `json:"starterRevision"`
	Branch          string    `json:"branch"`
	HeadSHA         string    `json:"headSha"`
	LastTestedSHA   string    `json:"lastTestedSha"`
	Status          string    `json:"status"`
	CreatedAt       time.Time `json:"createdAt"`
}

// EnsurePersonalAssignment creates the (module, user) repository
// idempotently at first authorized open. Existing assignments are returned
// unchanged: a new release never rewrites a learner's repository.
func (s *Service) EnsurePersonalAssignment(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID) (*PersonalAssignment, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	userID := actor.UserID // a personal assignment always belongs to the caller
	// Idempotent create: the unique (module, user) index arbitrates races.
	assignment, err := s.store.insertPersonalAssignment(ctx, moduleID, userID, actor.UserID)
	if err != nil {
		existing, findErr := s.store.personalAssignment(ctx, moduleID, userID)
		if findErr != nil {
			return nil, err
		}
		return existing, nil
	}
	return assignment, nil
}

// GetPersonalAssignment returns the caller's own assignment.
func (s *Service) GetPersonalAssignment(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID) (*PersonalAssignment, error) {
	if _, _, err := s.resolvePersonalModule(ctx, actor, moduleID); err != nil {
		return nil, err
	}
	assignment, err := s.store.personalAssignment(ctx, moduleID, actor.UserID)
	if err != nil {
		return nil, err
	}
	if assignment.UserID != actor.UserID {
		return nil, ErrForbidden
	}
	return assignment, nil
}

// PersonalTokenIssue is the one-time secret delivery payload.
type PersonalTokenIssue struct {
	Token     string     `json:"token"`
	TokenID   uuid.UUID  `json:"tokenId"`
	ExpiresAt time.Time  `json:"expiresAt"`
	RepoID    string     `json:"repoId"`
	CloneURL  string     `json:"cloneUrl"`
	Username  string     `json:"username"`
	RevokedAt *time.Time `json:"revokedAt,omitempty"`
}

// IssuePersonalRepositoryToken mints one scoped expiring token whose verifier
// is stored hashed. The plaintext is returned exactly once.
func (s *Service) IssuePersonalRepositoryToken(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID, ttl time.Duration) (*PersonalTokenIssue, error) {
	assignment, err := s.GetPersonalAssignment(ctx, actor, moduleID)
	if err != nil {
		return nil, err
	}
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return nil, fmt.Errorf("attackdefense: token entropy: %w", err)
	}
	token := "actfb-" + hex.EncodeToString(raw)
	if ttl <= 0 || ttl > 24*time.Hour {
		ttl = 8 * time.Hour
	}
	issued, err := s.store.insertPersonalToken(ctx, assignment.ID, actor.UserID, token, ttl)
	if err != nil {
		return nil, err
	}
	issued.Token = token // one-time delivery
	issued.RepoID = assignment.RepoID
	issued.Username = "student"
	return issued, nil
}

// RevokePersonalRepositoryToken revokes one of the caller's tokens; the
// revocation takes effect on the next request.
func (s *Service) RevokePersonalRepositoryToken(ctx context.Context, actor authorization.Principal, tokenID uuid.UUID) error {
	if actor.UserID == uuid.Nil {
		return ErrUnauthorized
	}
	return s.store.revokePersonalToken(ctx, tokenID, actor.UserID)
}

// PersonalRunRequest dispatches the manual run: the displayed expected SHA
// plus a fresh idempotency key. Push never calls this path. Kind selects the
// assessment direction: EXPLOIT (default) proves the learner can trigger the
// declared flaw in their own copy; PATCH proves the flaw is fixed and the
// service still passes regression.
type PersonalRunRequest struct {
	ExpectedCommitSHA string
	IdempotencyKey    string
	Kind              string
}

// PersonalRunStarted reports the accepted run.
type PersonalRunStarted struct {
	AttemptID      uuid.UUID `json:"attemptId"`
	AttemptNo      int       `json:"attemptNo"`
	PinnedCommit   string    `json:"pinnedCommit"`
	Kind           string    `json:"kind"`
	IdempotencyKey string    `json:"idempotencyKey"`
	Replay         bool      `json:"replay"`
}

// StartPersonalRun locks the assignment, verifies the authoritative head and
// pins the accepted commit. A moved head responds with conflict.
func (s *Service) StartPersonalRun(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID, request PersonalRunRequest) (*PersonalRunStarted, error) {
	if _, _, err := s.resolvePersonalModule(ctx, actor, moduleID); err != nil {
		return nil, err
	}
	if len(request.IdempotencyKey) < 16 || len(request.IdempotencyKey) > 128 {
		return nil, fmt.Errorf("%w: idempotency key length must be 16..128", ErrValidation)
	}
	kind := request.Kind
	if kind == "" {
		kind = RunKindExploit
	}
	if kind != RunKindExploit && kind != RunKindPatch {
		return nil, fmt.Errorf("%w: kind must be EXPLOIT or PATCH", ErrValidation)
	}
	sha, err := NormalizeCommitSHA(request.ExpectedCommitSHA)
	if err != nil {
		return nil, err
	}
	assignment, err := s.store.personalAssignment(ctx, moduleID, actor.UserID)
	if err != nil {
		return nil, err
	}
	if assignment.Status != "ACTIVE" {
		return nil, ErrForbidden
	}
	// The authoritative head must still match what the participant saw.
	if assignment.HeadSHA != sha {
		return nil, &ConflictError{CurrentHead: assignment.HeadSHA}
	}
	return s.store.insertPersonalAttempt(ctx, assignment, sha, request.IdempotencyKey, kind, actor.UserID)
}

// ConflictError reports a stale expected commit with the authoritative head.
type ConflictError struct {
	CurrentHead string
}

func (e *ConflictError) Error() string {
	return fmt.Sprintf("attackdefense: expected commit no longer matches head %s", shortSHA(e.CurrentHead))
}

// ErrValidation reports caller input problems.
var ErrValidation = fmt.Errorf("attackdefense: invalid input")

// shortSHA abbreviates a commit for safe messages.
func shortSHA(sha string) string {
	if len(sha) > 8 {
		return sha[:8]
	}
	return sha
}

// PersonalRun is one observed run of an attempt.
type PersonalRun struct {
	AttemptID  uuid.UUID  `json:"attemptId"`
	AttemptNo  int        `json:"attemptNo"`
	CommitSHA  string     `json:"commitSha"`
	Status     string     `json:"status"`
	Groups     []RunGroup `json:"groups,omitempty"`
	StartedAt  time.Time  `json:"startedAt"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
}

// RunGroup is one suite group in a learner-visible result.
type RunGroup struct {
	ID      string `json:"id"`
	Status  string `json:"status"`
	Summary string `json:"summary,omitempty"`
}

// PersonalAttempts lists the caller's own attempts newest first.
func (s *Service) PersonalAttempts(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID, limit int) ([]*PersonalRun, error) {
	if _, _, err := s.resolvePersonalModule(ctx, actor, moduleID); err != nil {
		return nil, err
	}
	assignment, err := s.store.personalAssignment(ctx, moduleID, actor.UserID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 100 {
		limit = 25
	}
	return s.store.listPersonalAttempts(ctx, assignment.ID, limit)
}

var _ = strings.TrimSpace

// EnsurePersonalAssignmentWithRepo creates (or returns) the caller's private
// assignment and provisions the bare repository at first authorized open:
// fresh object database, starter files from the module's assignment config,
// main branch, no hidden refs and no private suite history.
func (s *Service) EnsurePersonalAssignmentWithRepo(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID, git *GitService) (*PersonalAssignment, bool, error) {
	if _, _, err := s.resolvePersonalModule(ctx, actor, moduleID); err != nil {
		return nil, false, err
	}
	if git == nil {
		return nil, false, fmt.Errorf("%w: no git backend configured", ErrValidation)
	}
	existing, err := s.store.personalAssignment(ctx, moduleID, actor.UserID)
	if err == nil {
		// Idempotent open: never rewrite an existing learner repository.
		return existing, false, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return nil, false, err
	}
	assignment, err := s.store.insertPersonalAssignment(ctx, moduleID, actor.UserID, actor.UserID)
	if err != nil {
		// A concurrent first-open won the unique index: return theirs.
		existing, findErr := s.store.personalAssignment(ctx, moduleID, actor.UserID)
		if findErr != nil {
			return nil, false, err
		}
		return existing, false, nil
	}
	// Provision the bare repository and the starter commit. A failure here
	// removes the assignment row so a retry starts clean (compensating
	// transaction: DB intent vs external Git write cannot share one tx).
	if err := git.ProvisionStarter(ctx, assignment, s.starterFilesFor(ctx, moduleID)); err != nil {
		if err := s.store.deletePersonalAssignment(ctx, assignment.ID); err != nil {
			_ = err
		}
		return nil, false, err
	}
	return assignment, true, nil
}

// starterFilesFor resolves the module's starter file allowlist from the
// assignment configuration. The personal module carries its starter in
// ad_configs-style module settings; empty means the documented default
// (starter/message.txt) from the course package.
func (s *Service) starterFilesFor(ctx context.Context, moduleID uuid.UUID) map[string][]byte {
	return s.store.personalStarterFiles(ctx, moduleID)
}

// resolvePersonalModule gates every personal route: the module must exist, be
// an ATTACK_DEFENSE module, and the caller must be an authorized participant
// whose audience grants the module. It returns the board id and module
// context so routes never trust a client-specified board. Modules with legacy
// external assignments are rejected (personal mode is the discriminated
// variant; legacy modules keep their own flow).
func (s *Service) resolvePersonalModule(ctx context.Context, actor authorization.Principal, moduleID uuid.UUID) (uuid.UUID, *ModuleContext, error) {
	if actor.UserID == uuid.Nil {
		return uuid.Nil, nil, ErrUnauthorized
	}
	var boardID uuid.UUID
	var moduleType string
	if err := s.db.Pool.QueryRow(ctx, `SELECT board_id, type FROM modules WHERE id = $1`, moduleID).Scan(&boardID, &moduleType); err != nil {
		return uuid.Nil, nil, ErrNotFound
	}
	if moduleType != ModuleTypeAttackDefense {
		return uuid.Nil, nil, ErrForbidden
	}
	// Personal mode only: a module with legacy external assignments keeps its
	// own flow and must not grow personal repositories.
	var externalCount int
	if err := s.db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM ad_repository_assignments WHERE module_id = $1`, moduleID).Scan(&externalCount); err != nil {
		return uuid.Nil, nil, err
	}
	if externalCount > 0 {
		return uuid.Nil, nil, fmt.Errorf("%w: module uses the legacy external assignment flow", ErrValidation)
	}
	module, _, err := s.participantContext(ctx, actor, boardID, moduleID)
	if err != nil {
		return uuid.Nil, nil, ErrForbidden
	}
	return boardID, module, nil
}
