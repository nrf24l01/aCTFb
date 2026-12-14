package boards

import (
	"context"
	"testing"
	"time"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// V4 release fix RF03: a wrong answer on an AUTOMATIC task is a domain
// verdict, not "changes requested". The module listing may surface the caller's
// own review state for MANUAL/INSTANCE submissions only; automatic REJECTED
// verdicts must leave the tile projection empty.
func TestListTasksMySubmissionStatusIgnoresAutomaticVerdicts(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run board integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()
	service := newBoardService(t, db)

	adminID := createBoardUser(t, ctx, db, "v4_rf03_admin", []string{"admin"})
	p1 := createBoardUser(t, ctx, db, "v4_rf03_p1", []string{"user"})
	admin := authorization.Principal{UserID: adminID, GlobalRoles: []string{"admin"}}
	player := authorization.Principal{UserID: p1, GlobalRoles: []string{"user"}}

	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(time.Hour)
	board, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "v4-rf03", Name: "V4 RF03", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPublic, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		t.Fatalf("create board: %v", err)
	}
	// Two modules: the mixed-format rule requires single-format modules. The
	// FLAG module is where a wrong answer must NOT produce review state.
	flagModule, err := NewPostgresStore(db).CreateModule(ctx, CreateModuleParams{
		BoardID: board.ID, Name: "Flags", Type: ModuleTypeTasks,
		AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true, CreatedBy: adminID,
	}, AuditEventParams{Action: "test.module.seed", ResourceType: "module", ActorUserID: adminID})
	if err != nil {
		t.Fatalf("create flag module: %v", err)
	}
	reportModule, err := NewPostgresStore(db).CreateModule(ctx, CreateModuleParams{
		BoardID: board.ID, Name: "Reports", Type: ModuleTypeTasks,
		AllowedTaskTypes: []string{TaskTypeManual}, Enabled: true, CreatedBy: adminID,
	}, AuditEventParams{Action: "test.module.seed", ResourceType: "module", ActorUserID: adminID})
	if err != nil {
		t.Fatalf("create report module: %v", err)
	}
	flagTask, err := service.AdminCreateTask(ctx, admin, board.ID, flagModule.ID, CreateTaskInput{
		Title: "Automatic", Type: TaskTypeFlag, Category: "web", Points: 50, Visible: true,
		Submission:      SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerAutomatic},
		AcceptedAnswers: []string{"flag{rf03}"}, Instance: TaskInstanceInput{Enabled: false},
	})
	if err != nil {
		t.Fatalf("create flag task: %v", err)
	}
	reportTask, err := service.AdminCreateTask(ctx, admin, board.ID, reportModule.ID, CreateTaskInput{
		Title: "Report", Type: TaskTypeManual, Category: "reports", Points: 40, Visible: true,
		Submission: SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerManual},
		Instance:   TaskInstanceInput{Enabled: false},
	})
	if err != nil {
		t.Fatalf("create report task: %v", err)
	}
	if err := service.AdminAddParticipant(ctx, admin, board.ID, p1); err != nil {
		t.Fatalf("add p1: %v", err)
	}
	if _, err := service.AdminBoardAction(ctx, admin, board.ID, BoardActionPublish); err != nil {
		t.Fatalf("publish: %v", err)
	}

	// A wrong FLAG answer is a rejected AUTOMATIC verdict.
	if _, err := service.SubmitTask(ctx, player, TaskPath{BoardID: board.ID, ModuleID: flagModule.ID, TaskID: flagTask.ID},
		"v4-rf03-wrong-0001", SubmitInput{Text: "flag{nope}"}); err != nil {
		t.Fatalf("wrong flag submit: %v", err)
	}
	flagPage, err := service.ListTasks(ctx, player, board.ID, flagModule.ID, ListQuery{})
	if err != nil {
		t.Fatalf("list flag tasks: %v", err)
	}
	if flagPage.Items[0].MySubmissionStatus != nil {
		t.Fatalf("automatic REJECTED must not surface as review state, got %v", *flagPage.Items[0].MySubmissionStatus)
	}
	if flagPage.Items[0].Solved {
		t.Fatal("wrong flag must not mark the task solved")
	}

	// The correct answer accepts: still no review state, solved set.
	if _, err := service.SubmitTask(ctx, player, TaskPath{BoardID: board.ID, ModuleID: flagModule.ID, TaskID: flagTask.ID},
		"v4-rf03-right-0001", SubmitInput{Text: "flag{rf03}"}); err != nil {
		t.Fatalf("right flag submit: %v", err)
	}
	flagPage, err = service.ListTasks(ctx, player, board.ID, flagModule.ID, ListQuery{})
	if err != nil {
		t.Fatalf("relist flag tasks: %v", err)
	}
	if flagPage.Items[0].MySubmissionStatus != nil {
		t.Fatalf("accepted task must not carry review state, got %v", *flagPage.Items[0].MySubmissionStatus)
	}

	// Manual pending keeps working (existing behavior, pinned here).
	if _, err := service.SubmitTask(ctx, player, TaskPath{BoardID: board.ID, ModuleID: reportModule.ID, TaskID: reportTask.ID},
		"v4-rf03-manual-0001", SubmitInput{Text: "report"}); err != nil {
		t.Fatalf("manual submit: %v", err)
	}
	reportPage, err := service.ListTasks(ctx, player, board.ID, reportModule.ID, ListQuery{})
	if err != nil {
		t.Fatalf("list report tasks: %v", err)
	}
	if reportPage.Items[0].MySubmissionStatus == nil || *reportPage.Items[0].MySubmissionStatus != SubmissionStatusPendingRev {
		t.Fatalf("manual pending review state missing: %v", reportPage.Items[0].MySubmissionStatus)
	}
}
