package boards

import (
	"context"
	"encoding/base64"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/access"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/config"
	"github.com/nrf24l01/actfb/internal/platform/ratelimit"
	"github.com/nrf24l01/actfb/internal/platform/secrets"
)

// TestFlagWithRuntimeContract covers the instance-backed FLAG model (brief
// section 1): answer evaluation (FLAG/AUTOMATIC/TEXT + accepted answers) and
// runtime provisioning (instance.enabled + an approved template) are
// independent. FLAG and MANUAL tasks may enable a runtime; EXTENSION may not;
// legacy INSTANCE keeps its manual+runtime shape.
func TestFlagWithRuntimeContract(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run the flag runtime contract test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()

	sealer, err := secrets.NewCipher(base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef")), 1)
	if err != nil {
		t.Fatal(err)
	}
	authz := authorization.NewAuthorizer(db)
	accessSvc := access.NewService(db, authz)
	binder := &recordingBinder{}
	service := NewService(NewPostgresStore(db), authz, SystemClock{}, ratelimit.NewMemoryLimiter(512),
		WithArgon2Config(config.Argon2idConfig{Time: 1, Memory: 8 * 1024, Threads: 1, KeyLen: 32}),
		WithIdempotencySecret("flag-runtime-secret"), WithAccessPolicy(accessSvc),
		WithAccessService(accessSvc), WithSealer(sealer), WithInstanceBinder(binder))

	adminID := createBoardUser(t, ctx, db, "flag_runtime_admin", []string{"admin"})
	admin := authorization.Principal{UserID: adminID, GlobalRoles: []string{"admin"}}
	now := time.Now().UTC()
	start, end := now.Add(-time.Hour), now.Add(time.Hour)
	board, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "flag-runtime", Name: "Flag Runtime", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPrivate,
		RatingVisibility: RatingPublic, StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		t.Fatal(err)
	}
	flagModule := mustModule(t, ctx, service, admin, board.ID, "Flags", []string{TaskTypeFlag})
	manualModule := mustModule(t, ctx, service, admin, board.ID, "Manuals", []string{TaskTypeManual})

	templateID := uuid.New()

	// FLAG + runtime: the preferred representation for an instance-backed
	// automatic flag challenge.
	flagName := "Image Viewer"
	flagTask, err := service.AdminCreateTask(ctx, admin, board.ID, flagModule.ID, CreateTaskInput{
		Title: flagName, Type: TaskTypeFlag, Category: "web", Description: "see the image", Points: 200, Visible: true,
		Submission:      SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerAutomatic},
		AcceptedAnswers: []string{"actfb{flag_with_runtime}"},
		Instance: TaskInstanceInput{
			Enabled: true, HasDeploymentTemplate: true, HasTemplateVersion: true,
			DeploymentTemplateID: &templateID, TemplateVersion: intPtr(1),
		},
	})
	if err != nil {
		t.Fatalf("create FLAG with runtime: %v", err)
	}
	if !flagTask.InstanceEnabled {
		t.Fatalf("FLAG task instance_enabled = false, want true")
	}
	if binder.calls != 1 {
		t.Fatalf("binder calls = %d, want 1 for FLAG with runtime", binder.calls)
	}

	// MANUAL + runtime is allowed too (legacy INSTANCE normalized shape).
	_, err = service.AdminCreateTask(ctx, admin, board.ID, manualModule.ID, CreateTaskInput{
		Title: "Pentest report", Type: TaskTypeManual, Category: "web", Description: "report", Points: 50, Visible: true,
		Submission: SubmissionPolicyInput{Mode: SubmissionModeTextAndFiles, Checker: SubmissionCheckerManual},
		Instance: TaskInstanceInput{
			Enabled: true, HasDeploymentTemplate: true, HasTemplateVersion: true,
			DeploymentTemplateID: &templateID, TemplateVersion: intPtr(1),
		},
	})
	if err != nil {
		t.Fatalf("create MANUAL with runtime: %v", err)
	}
	if binder.calls != 2 {
		t.Fatalf("binder calls = %d, want 2 after MANUAL with runtime", binder.calls)
	}

	// EXTENSION may not carry a runtime (pure validator keeps that rule; the
	// module type itself is separate from TASKS).
	if err := validateTaskInput(Task{
		Type: TaskTypeExtension, Title: "Plugin task", Category: "web", Description: "plugin",
		Points: 10, SubmissionMode: SubmissionModeText, SubmissionChecker: SubmissionCheckerPlugin,
		InstanceEnabled: true, ExtensionKey: "plugin.example.checker.extension",
	}, Module{Type: ModuleTypeExtension, ExtensionKey: "plugin.example.checker", Enabled: true,
		AllowedTaskTypes: []string{TaskTypeExtension}}); err == nil {
		t.Fatalf("EXTENSION with runtime passed validateTaskInput, want a validation error")
	}

	// Publishing must accept the FLAG-with-runtime task (the old gate rejected
	// instance_enabled on FLAG) while keeping EXTENSION runtime-free.
	if _, err := service.AdminBoardAction(ctx, admin, board.ID, BoardActionPublish); err != nil {
		t.Fatalf("publish board with FLAG+runtime: %v", err)
	}
}

// TestFlagWithRuntimeSolve proves the §6 gate for the new contract: a static
// FLAG answer on a runtime-backed task is verified automatically, credits the
// real score and lands in the subject's history.
func TestFlagWithRuntimeSolve(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run the flag runtime solve test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()

	sealer, err := secrets.NewCipher(base64.StdEncoding.EncodeToString([]byte("0123456789abcdef0123456789abcdef")), 1)
	if err != nil {
		t.Fatal(err)
	}
	authz := authorization.NewAuthorizer(db)
	accessSvc := access.NewService(db, authz)
	binder := &recordingBinder{}
	service := NewService(NewPostgresStore(db), authz, SystemClock{}, ratelimit.NewMemoryLimiter(512),
		WithArgon2Config(config.Argon2idConfig{Time: 1, Memory: 8 * 1024, Threads: 1, KeyLen: 32}),
		WithIdempotencySecret("flag-runtime-solve"), WithAccessPolicy(accessSvc),
		WithAccessService(accessSvc), WithSealer(sealer), WithInstanceBinder(binder))

	adminID := createBoardUser(t, ctx, db, "flag_solve_admin", []string{"admin"})
	playerID := createBoardUser(t, ctx, db, "flag_solve_player", []string{"user"})
	admin := authorization.Principal{UserID: adminID, GlobalRoles: []string{"admin"}}
	now := time.Now().UTC()
	start, end := now.Add(-time.Hour), now.Add(time.Hour)
	board, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "flag-solve", Name: "Flag Solve", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPrivate,
		RatingVisibility: RatingPublic, StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		t.Fatal(err)
	}
	module := mustModule(t, ctx, service, admin, board.ID, "Flags", []string{TaskTypeFlag})
	templateID := uuid.New()
	task, err := service.AdminCreateTask(ctx, admin, board.ID, module.ID, CreateTaskInput{
		Title: "Image Viewer", Type: TaskTypeFlag, Category: "web", Description: "see the image",
		Points: 200, Visible: true,
		Submission:      SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerAutomatic},
		AcceptedAnswers: []string{"actfb{runtime_flag}"},
		Instance: TaskInstanceInput{
			Enabled: true, HasDeploymentTemplate: true, HasTemplateVersion: true,
			DeploymentTemplateID: &templateID, TemplateVersion: intPtr(1),
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.AdminAddParticipant(ctx, admin, board.ID, playerID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.AdminBoardAction(ctx, admin, board.ID, BoardActionPublish); err != nil {
		t.Fatal(err)
	}

	player := authorization.Principal{UserID: playerID, GlobalRoles: []string{"user"}}
	// A wrong flag is recorded as a REJECTED attempt and never credits points.
	rejected, err := service.SubmitTask(ctx, player, TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: task.ID},
		"runtime-solve-key-0001", SubmitInput{Text: "actfb{wrong}"})
	if err != nil {
		t.Fatalf("wrong flag submit: %v", err)
	}
	if rejected.Status != SubmissionStatusRejected || rejected.ScoreAwarded != nil {
		t.Fatalf("wrong flag = %s/%v, want REJECTED with no score", rejected.Status, rejected.ScoreAwarded)
	}
	// The correct flag is verified automatically and credits the real score.
	submission, err := service.SubmitTask(ctx, player, TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: task.ID},
		"runtime-solve-key-0002", SubmitInput{Text: "actfb{runtime_flag}"})
	if err != nil {
		t.Fatalf("submit correct flag: %v", err)
	}
	if submission.Status != SubmissionStatusAccepted {
		t.Fatalf("submission status = %s, want ACCEPTED", submission.Status)
	}
	if submission.ScoreAwarded == nil || *submission.ScoreAwarded != 200 {
		t.Fatalf("score awarded = %v, want 200", submission.ScoreAwarded)
	}
}

func mustModule(t *testing.T, ctx context.Context, service *Service, admin authorization.Principal, boardID uuid.UUID, name string, types []string) *Module {
	t.Helper()
	module, err := service.AdminCreateModule(ctx, admin, boardID, CreateModuleInput{
		Name: name, Type: ModuleTypeTasks, AllowedTaskTypes: types, Enabled: true,
	})
	if err != nil {
		t.Fatalf("create module %q: %v", name, err)
	}
	return module
}
