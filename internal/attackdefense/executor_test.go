package attackdefense

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// A15/A16/A17 userline: the personal run executor processes a QUEUED attempt
// against the learner's repository checkout, awards through the canonical
// ledger (no double-award on replay), and marks the attempt PASSED/FAILED.
func TestPersonalRunExecutorLifecycle(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openADTestDB(t)
	defer cleanup()
	store, err := NewStore(db)
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	checker := &fakePersonalChecker{verdict: personalPassVerdict()}
	service, err := NewService(db, authorization.NewAuthorizer(db), nil,
		WithStore(store), WithChecker(checker))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}

	adminID := seedAdminWithRole(t, ctx, db)
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'exec-b','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, adminID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	seedPersonalModule(t, ctx, db, boardID, moduleID, adminID)
	studentID := seedADUser(t, ctx, db, "student")
	seedParticipant(t, ctx, db, boardID, studentID)

	// Vulnerability the suite checks.
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO ad_vulnerabilities (module_id, key, title, exploit_points, patch_points, exploit_test_selector, patch_test_selector)
		VALUES ($1,'v1','One',100,50,'TestV1Exploit','TestV1Patch')
	`, moduleID); err != nil {
		t.Fatalf("seed vulnerability: %v", err)
	}

	student := authorization.Principal{UserID: studentID}
	assignment, err := service.EnsurePersonalAssignment(ctx, student, moduleID)
	if err != nil {
		t.Fatalf("ensure: %v", err)
	}
	// The executor reads the repository from the git service's root.
	gitServiceRoot := t.TempDir()
	git := NewGitService(store, gitServiceRoot)
	if err := git.EnsureRepository(ctx, assignment); err != nil {
		t.Fatalf("provision repository: %v", err)
	}

	// Commit real learner files into the bare repository and pin them.
	head, err := commitTreeDirect(ctx, git.RepoDir(assignment.RepoID), map[string]string{
		"main.py": "print('exploit')\n",
	}, "pinned learner work")
	if err != nil {
		t.Fatalf("commit learner files: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `UPDATE ad_personal_assignments SET head_sha = $2 WHERE id = $1`, assignment.ID, head); err != nil {
		t.Fatalf("set head: %v", err)
	}

	started, err := service.StartPersonalRun(ctx, student, moduleID, PersonalRunRequest{
		ExpectedCommitSHA: head,
		IdempotencyKey:    "executor-key-0000001",
	})
	if err != nil {
		t.Fatalf("StartPersonalRun: %v", err)
	}

	// The executor processes the attempt: check runs, awards land, attempt
	// becomes PASSED.
	executor := NewPersonalRunExecutor(service, store, checker, ExecutorOptions{
		RepoRoot:    gitServiceRoot, // the bare-repo root the executor archives from
		MaxAttempts: 5,
		RunnerImage: "registry.local/checker@sha256:" + strings.Repeat("ab", 32),
	})
	if err := executor.ProcessOne(ctx); err != nil {
		t.Fatalf("ProcessOne: %v", err)
	}

	attempts, err := service.PersonalAttempts(ctx, student, moduleID, 10)
	if err != nil {
		t.Fatalf("PersonalAttempts: %v", err)
	}
	if len(attempts) != 1 {
		t.Fatalf("attempts = %d", len(attempts))
	}
	if attempts[0].Status != "PASSED" {
		t.Fatalf("attempt status = %s, want PASSED", attempts[0].Status)
	}
	if attempts[0].FinishedAt == nil {
		t.Fatal("attempt not finished")
	}

	// The checker ran against the PINNED tree: the exploit file the learner
	// pushed must have been present in the checkout at check time.
	if !containsString(keys(checker.SourceContents), "main.py") {
		t.Fatalf("checker source missing pinned learner file: contents=%v", checker.SourceContents)
	}
	if checker.SourceContents["main.py"] != "print('exploit')\n" {
		t.Fatalf("checker source content = %q", checker.SourceContents["main.py"])
	}

	// The award landed through the canonical ledger.
	if !hasAwardPoints(t, ctx, db, moduleID, studentID, "v1", 100) {
		t.Fatal("award not recorded")
	}

	// Processing again is a no-op (attempt already terminal).
	if err := executor.ProcessOne(ctx); err != nil {
		t.Fatalf("ProcessOne second: %v", err)
	}
	if !hasAwardPoints(t, ctx, db, moduleID, studentID, "v1", 100) {
		t.Fatal("second processing double-awarded")
	}

	// The same idempotency key returns the original run.
	replay, err := service.StartPersonalRun(ctx, student, moduleID, PersonalRunRequest{
		ExpectedCommitSHA: head,
		IdempotencyKey:    "executor-key-0000001",
	})
	if err != nil {
		t.Fatalf("replay: %v", err)
	}
	if !replay.Replay || replay.AttemptID != started.AttemptID {
		t.Fatalf("replay = %+v", replay)
	}
}

// fakePersonalChecker records the request and returns a scripted verdict.
// SourceContents snapshots the checkout AT CHECK TIME: the executor deletes
// the checkout when execute() returns, so asserting afterwards would read a
// deleted directory (that was my earlier false failure).
type fakePersonalChecker struct {
	verdict        Verdict
	err            error
	LastSource     string
	SourceContents map[string]string
}

func (c *fakePersonalChecker) ValidateRunnerImage(image string) error { return nil }

func (c *fakePersonalChecker) Check(ctx context.Context, req CheckRequest) (CheckResult, error) {
	c.LastSource = req.SourceDir
	c.SourceContents = map[string]string{}
	if entries, readErr := os.ReadDir(req.SourceDir); readErr == nil {
		for _, entry := range entries {
			if !entry.IsDir() {
				data, readErr := os.ReadFile(filepath.Join(req.SourceDir, entry.Name()))
				if readErr == nil {
					c.SourceContents[entry.Name()] = string(data)
				}
			}
		}
	}
	if c.err != nil {
		return CheckResult{}, c.err
	}
	return CheckResult{Verdict: c.verdict}, nil
}

func personalPassVerdict() Verdict {
	fixed := true
	passed := true
	return Verdict{Vulnerabilities: []VerdictVulnerability{{
		Key:              "v1",
		Status:           "PASSED",
		SecurityFixed:    &fixed,
		RegressionPassed: &passed,
	}}}
}

// seedPersonalModule seeds the ATTACK_DEFENSE module in personal mode.
func seedPersonalModule(t *testing.T, ctx context.Context, db dbHandleA, boardID, moduleID, adminID uuid.UUID) {
	t.Helper()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Course','ATTACK_DEFENSE',ARRAY['EXPLOIT','PATCH']::text[],$3)
	`, moduleID, boardID, adminID); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO ad_configs (module_id, default_source_branch, default_exploit_branch, runner_image, run_timeout_seconds, max_concurrent_runs_per_subject, created_by)
		VALUES ($1,'main','main','registry.local/checker@sha256:`+strings.Repeat("ab", 32)+`',60,2,$2)
	`, moduleID, adminID); err != nil {
		t.Fatalf("seed ad config: %v", err)
	}
}

// seedParticipant joins a user to the board.
func seedParticipant(t *testing.T, ctx context.Context, db dbHandleA, boardID, userID uuid.UUID) {
	t.Helper()
	if _, err := db.Pool.Exec(ctx, `INSERT INTO board_participants (board_id,user_id) VALUES ($1,$2)`, boardID, userID); err != nil {
		t.Fatalf("seed participant: %v", err)
	}
}

func containsString(list []string, want string) bool {
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}

func keys(m map[string]string) []string {
	out := make([]string, 0, len(m))
	for key := range m {
		out = append(out, key)
	}
	return out
}
