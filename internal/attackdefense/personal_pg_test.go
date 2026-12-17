package attackdefense

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

func seedADUser(t *testing.T, ctx context.Context, db *postgres.DB, prefix string) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1,$2,$3,'x',true)
	`, id, prefix+"-"+uuid.NewString()[:8], prefix+"-"+uuid.NewString()[:8]+"@example.test"); err != nil {
		t.Fatal(err)
	}
	return id
}

// A15/A16 backend: personal assignment lifecycle, one-time tokens, manual
// runs bound to the exact commit with idempotency and attempt versioning.
func TestPersonalAssignmentLifecycle(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanupDB := openADTestDB(t)
	defer cleanupDB()
	store, err := NewStore(db)
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	service, err := NewService(db, nil, nil, WithStore(store))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	adminID := seedADUser(t, ctx, db, "admin")
	userID := seedADUser(t, ctx, db, "student")
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'adp','Personal A+D','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, adminID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Course','ATTACK_DEFENSE',ARRAY['EXPLOIT','PATCH']::text[],$3)
	`, moduleID, boardID, adminID); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `INSERT INTO board_participants (board_id,user_id) VALUES ($1,$2)`, boardID, userID); err != nil {
		t.Fatalf("seed participant: %v", err)
	}

	student := authorization.Principal{UserID: userID}

	// 1. Ensure idempotency: same (module, user) → same repository.
	first, err := service.EnsurePersonalAssignment(ctx, student, moduleID)
	if err != nil {
		t.Fatalf("EnsurePersonalAssignment: %v", err)
	}
	again, err := service.EnsurePersonalAssignment(ctx, student, moduleID)
	if err != nil {
		t.Fatalf("EnsurePersonalAssignment again: %v", err)
	}
	if first.RepoID != again.RepoID || first.ID != again.ID {
		t.Fatalf("assignment not idempotent: %s vs %s", first.RepoID, again.RepoID)
	}

	// 2. Another user gets their own private assignment.
	other := authorization.Principal{UserID: seedADUser(t, ctx, db, "other")}
	otherAssignment, err := service.EnsurePersonalAssignment(ctx, other, moduleID)
	if err != nil {
		t.Fatalf("other assignment: %v", err)
	}
	if otherAssignment.RepoID == first.RepoID {
		t.Fatal("repo id shared across users")
	}

	// 3. Token issue: plaintext delivered once, verifier stored hashed.
	issued, err := service.IssuePersonalRepositoryToken(ctx, student, moduleID, time.Hour)
	if err != nil {
		t.Fatalf("IssuePersonalRepositoryToken: %v", err)
	}
	if issued.Token == "" || len(issued.Token) < 24 {
		t.Fatalf("token = %q", issued.Token)
	}
	var verifierLen int
	if err := db.Pool.QueryRow(ctx, `SELECT octet_length(verifier) FROM ad_personal_tokens WHERE id = $1`, issued.TokenID).Scan(&verifierLen); err != nil {
		t.Fatalf("token read: %v", err)
	}
	if verifierLen != 32 {
		t.Fatalf("verifier length = %d, want 32 (hashed)", verifierLen)
	}

	// 4. Token auth resolves the assignment scope; a wrong token is denied.
	authed, err := store.PersonalTokenAuth(ctx, issued.Token)
	if err != nil {
		t.Fatalf("PersonalTokenAuth: %v", err)
	}
	if authed.ID != first.ID {
		t.Fatalf("token resolved to %s, want %s", authed.ID, first.ID)
	}
	if _, err := store.PersonalTokenAuth(ctx, issued.Token+"x"); err == nil {
		t.Fatal("wrong token accepted")
	}

	// 5. Revocation takes effect immediately.
	if err := service.RevokePersonalRepositoryToken(ctx, student, issued.TokenID); err != nil {
		t.Fatalf("Revoke: %v", err)
	}
	if _, err := store.PersonalTokenAuth(ctx, issued.Token); err == nil {
		t.Fatal("revoked token still authenticates")
	}

	// 6. Manual run: push recorded the head; the run pins the exact commit.
	head := strings.Repeat("ab", 20)
	if _, err := db.Pool.Exec(ctx, `UPDATE ad_personal_assignments SET head_sha = $2 WHERE id = $1`, first.ID, head); err != nil {
		t.Fatalf("set head: %v", err)
	}
	started, err := service.StartPersonalRun(ctx, student, moduleID, PersonalRunRequest{
		ExpectedCommitSHA: head, IdempotencyKey: "key-000000000000001",
	})
	if err != nil {
		t.Fatalf("StartPersonalRun: %v", err)
	}
	if started.Replay || started.AttemptNo != 1 || started.PinnedCommit != head {
		t.Fatalf("started = %+v", started)
	}

	// 7. Same key replays the original attempt.
	replay, err := service.StartPersonalRun(ctx, student, moduleID, PersonalRunRequest{
		ExpectedCommitSHA: head, IdempotencyKey: "key-000000000000001",
	})
	if err != nil {
		t.Fatalf("replay: %v", err)
	}
	if !replay.Replay || replay.AttemptID != started.AttemptID {
		t.Fatalf("replay = %+v", replay)
	}

	// 8. Fresh key + same SHA is a deliberate rerun: new attempt number.
	rerun, err := service.StartPersonalRun(ctx, student, moduleID, PersonalRunRequest{
		ExpectedCommitSHA: head, IdempotencyKey: "key-000000000000002",
	})
	if err != nil {
		t.Fatalf("rerun: %v", err)
	}
	if rerun.Replay || rerun.AttemptNo != 2 {
		t.Fatalf("rerun = %+v", rerun)
	}

	// 9. Stale expected commit conflicts with the authoritative head.
	newHead := strings.Repeat("cd", 20)
	if _, err := db.Pool.Exec(ctx, `UPDATE ad_personal_assignments SET head_sha = $2 WHERE id = $1`, first.ID, newHead); err != nil {
		t.Fatalf("move head: %v", err)
	}
	if _, err := service.StartPersonalRun(ctx, student, moduleID, PersonalRunRequest{
		ExpectedCommitSHA: head, IdempotencyKey: "key-000000000000003",
	}); err == nil {
		t.Fatal("stale commit accepted")
	} else if _, ok := err.(*ConflictError); !ok {
		t.Fatalf("stale error = %T (%v), want ConflictError", err, err)
	}

	// 10. Attempts history preserves provenance.
	attempts, err := service.PersonalAttempts(ctx, student, moduleID, 10)
	if err != nil {
		t.Fatalf("PersonalAttempts: %v", err)
	}
	if len(attempts) != 2 {
		t.Fatalf("attempts = %d, want 2", len(attempts))
	}
	if attempts[0].CommitSHA != head || attempts[0].AttemptNo != 2 {
		t.Fatalf("newest attempt = %+v", attempts[0])
	}
}

// The personal gate: non-participants and non-ATTACK_DEFENSE modules are
// refused before any repository is provisioned.
func TestPersonalAssignmentGate(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := openADTestDB(t)
	defer cleanup()
	store, err := NewStore(db)
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	service, err := NewService(db, authorization.NewAuthorizer(db), nil, WithStore(store))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	git := NewGitService(store, t.TempDir())

	adminID := seedADUser(t, ctx, db, "admin")
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'gate-a','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, adminID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks','TASKS',ARRAY['FLAG']::text[],$3)
	`, moduleID, boardID, adminID); err != nil {
		t.Fatalf("seed module: %v", err)
	}

	student := authorization.Principal{UserID: seedADUser(t, ctx, db, "student")}
	// A TASKS module must never grow a personal repository.
	if _, _, err := service.EnsurePersonalAssignmentWithRepo(ctx, student, moduleID, git); err == nil {
		t.Fatal("non-ATTACK_DEFENSE module accepted")
	} else if !errors.Is(err, ErrForbidden) {
		t.Fatalf("err = %v, want ErrForbidden", err)
	}

	// Convert the module to ATTACK_DEFENSE; the student is still not a board
	// participant and must be refused.
	if _, err := db.Pool.Exec(ctx, `UPDATE modules SET type = 'ATTACK_DEFENSE' WHERE id = $1`, moduleID); err != nil {
		t.Fatalf("convert module: %v", err)
	}
	if _, _, err := service.EnsurePersonalAssignmentWithRepo(ctx, student, moduleID, git); err == nil {
		t.Fatal("non-participant accepted")
	} else if !errors.Is(err, ErrForbidden) {
		t.Fatalf("err = %v, want ErrForbidden", err)
	}

	// Joining the board grants access.
	if _, err := db.Pool.Exec(ctx, `INSERT INTO board_participants (board_id,user_id) VALUES ($1,$2)`, boardID, student.UserID); err != nil {
		t.Fatalf("seed participant: %v", err)
	}
	assignment, created, err := service.EnsurePersonalAssignmentWithRepo(ctx, student, moduleID, git)
	if err != nil {
		t.Fatalf("participant ensure: %v", err)
	}
	if !created {
		t.Fatal("first open should report created")
	}
	_ = assignment
}
