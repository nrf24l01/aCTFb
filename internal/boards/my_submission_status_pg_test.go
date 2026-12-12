package boards

import (
	"context"
	"testing"
	"time"

	"github.com/nrf24l01/actfb/internal/access"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/platform/ratelimit"
)

// The V4 challenge tile shows the caller's own pending-review/rejected state.
// The module task listing must expose that state additively, subject-scoped:
// nobody else's submission status may leak into the list.
func TestListTasksExposesOwnSubmissionStatus(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run board integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()
	service := newBoardService(t, db)

	adminID := createBoardUser(t, ctx, db, "v4_status_admin", []string{"admin"})
	p1 := createBoardUser(t, ctx, db, "v4_status_p1", []string{"user"})
	p2 := createBoardUser(t, ctx, db, "v4_status_p2", []string{"user"})
	admin := authorization.Principal{UserID: adminID, GlobalRoles: []string{"admin"}}
	pp1 := authorization.Principal{UserID: p1, GlobalRoles: []string{"user"}}
	pp2 := authorization.Principal{UserID: p2, GlobalRoles: []string{"user"}}

	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(time.Hour)
	board, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "v4-status", Name: "V4 Status", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPublic, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		t.Fatalf("create board: %v", err)
	}
	module, err := NewPostgresStore(db).CreateModule(ctx, CreateModuleParams{
		BoardID: board.ID, Name: "Reports", Type: ModuleTypeTasks,
		AllowedTaskTypes: []string{TaskTypeManual}, Enabled: true, CreatedBy: adminID,
	}, AuditEventParams{Action: "test.module.seed", ResourceType: "module", ActorUserID: adminID})
	if err != nil {
		t.Fatalf("create module: %v", err)
	}
	report, err := service.AdminCreateTask(ctx, admin, board.ID, module.ID, CreateTaskInput{
		Title: "Report", Type: TaskTypeManual, Category: "reports", Points: 60, Visible: true,
		Submission: SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerManual},
		Instance:   TaskInstanceInput{Enabled: false},
	})
	if err != nil {
		t.Fatalf("create task: %v", err)
	}
	if err := service.AdminAddParticipant(ctx, admin, board.ID, p1); err != nil {
		t.Fatalf("add p1: %v", err)
	}
	if err := service.AdminAddParticipant(ctx, admin, board.ID, p2); err != nil {
		t.Fatalf("add p2: %v", err)
	}
	if _, err := service.AdminBoardAction(ctx, admin, board.ID, BoardActionPublish); err != nil {
		t.Fatalf("publish: %v", err)
	}

	list := func(principal authorization.Principal) map[string]*string {
		page, err := service.ListTasks(ctx, principal, board.ID, module.ID, ListQuery{})
		if err != nil {
			t.Fatalf("list tasks: %v", err)
		}
		states := make(map[string]*string, len(page.Items))
		for _, task := range page.Items {
			states[task.Title] = task.MySubmissionStatus
		}
		return states
	}

	// Idle: no status for anyone.
	if got := list(pp1)[report.Title]; got != nil {
		t.Fatalf("idle status = %v, want nil", *got)
	}

	pending, err := service.SubmitTask(ctx, pp1, TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: report.ID},
		"v4-status-pending-0001", SubmitInput{Text: "first attempt"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	if got := list(pp1)[report.Title]; got == nil || *got != SubmissionStatusPendingRev {
		t.Fatalf("pending list status = %v, want PENDING_REVIEW", got)
	}
	// Subject-scoped: the other participant must not inherit the state.
	if got := list(pp2)[report.Title]; got != nil {
		t.Fatalf("other subject status = %v, want nil", *got)
	}

	if _, err := service.AdminReviewSubmission(ctx, admin, board.ID, pending.ID,
		ReviewInput{Decision: ReviewDecisionReject, Message: ptrString("try again")}, "v4-status-review-0001"); err != nil {
		t.Fatalf("reject: %v", err)
	}
	if got := list(pp1)[report.Title]; got == nil || *got != SubmissionStatusRejected {
		t.Fatalf("rejected list status = %v, want REJECTED", got)
	}

	// An accepted (FLAG) subject keeps no review state: solved carries the tile.
	second, err := service.SubmitTask(ctx, pp1, TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: report.ID},
		"v4-status-pending-0002", SubmitInput{Text: "second attempt"})
	if err != nil {
		t.Fatalf("second submit: %v", err)
	}
	if _, err := service.AdminReviewSubmission(ctx, admin, board.ID, second.ID,
		ReviewInput{Decision: ReviewDecisionAccept}, "v4-status-review-0002"); err != nil {
		t.Fatalf("accept: %v", err)
	}
	page, err := service.ListTasks(ctx, pp1, board.ID, module.ID, ListQuery{})
	if err != nil {
		t.Fatalf("relist: %v", err)
	}
	for _, task := range page.Items {
		if task.Title == report.Title && task.MySubmissionStatus != nil {
			t.Fatalf("accepted status = %v, want nil", *task.MySubmissionStatus)
		}
		if task.Title == report.Title && !task.Solved {
			t.Fatalf("accepted task not marked solved")
		}
	}
}

func newBoardService(t testing.TB, db *postgres.DB) *Service {
	t.Helper()
	authz := authorization.NewAuthorizer(db)
	accessSvc := access.NewService(db, authz)
	return NewService(NewPostgresStore(db), authz, SystemClock{}, ratelimit.NewMemoryLimiter(512),
		WithIdempotencySecret("v4-status-secret"), WithAccessPolicy(accessSvc), WithAccessService(accessSvc))
}

func ptrString(value string) *string { return &value }
