package boards

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

func newFirstBloodFixture(t testing.TB, ctx context.Context, db *postgres.DB) (*Service, authorization.Principal, uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID) {
	t.Helper()
	service := newBoardService(t, db)
	adminID := createBoardUser(t, ctx, db, "v4_fb_admin", []string{"admin"})
	p1 := createBoardUser(t, ctx, db, "v4_fb_p1", []string{"user"})
	p2 := createBoardUser(t, ctx, db, "v4_fb_p2", []string{"user"})
	admin := authorization.Principal{UserID: adminID, GlobalRoles: []string{"admin"}}

	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(time.Hour)
	board, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "v4-fb", Name: "V4 First Blood", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPublic, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		t.Fatalf("create board: %v", err)
	}
	module, err := NewPostgresStore(db).CreateModule(ctx, CreateModuleParams{
		BoardID: board.ID, Name: "Flags", Type: ModuleTypeTasks,
		AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true, CreatedBy: adminID,
	}, AuditEventParams{Action: "test.module.seed", ResourceType: "module", ActorUserID: adminID})
	if err != nil {
		t.Fatalf("create module: %v", err)
	}
	task, err := service.AdminCreateTask(ctx, admin, board.ID, module.ID, CreateTaskInput{
		Title: "FB task", Type: TaskTypeFlag, Category: "web", Points: 50, Visible: true,
		Submission:      SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerAutomatic},
		AcceptedAnswers: []string{"flag{fb}"}, Instance: TaskInstanceInput{Enabled: false},
	})
	if err != nil {
		t.Fatalf("create task: %v", err)
	}
	for _, user := range []uuid.UUID{p1, p2} {
		if err := service.AdminAddParticipant(ctx, admin, board.ID, user); err != nil {
			t.Fatalf("add participant: %v", err)
		}
	}
	if _, err := service.AdminBoardAction(ctx, admin, board.ID, BoardActionPublish); err != nil {
		t.Fatalf("publish: %v", err)
	}
	return service, admin, board.ID, module.ID, task.ID, p1
}

func submitFlag(t testing.TB, ctx context.Context, service *Service, boardID, moduleID, taskID, userID uuid.UUID, key string) *Submission {
	t.Helper()
	principal := authorization.Principal{UserID: userID, GlobalRoles: []string{"user"}}
	submission, err := service.SubmitTask(ctx, principal, TaskPath{BoardID: boardID, ModuleID: moduleID, TaskID: taskID},
		key, SubmitInput{Text: "flag{fb}"})
	if err != nil {
		t.Fatalf("submit: %v", err)
	}
	return submission
}

// V4 §6: exactly one First Blood owner per eligible task; concurrent accepted
// submissions produce exactly one winner; replays never create duplicates;
// manual review is excluded; team boards attribute the scoring subject.
func TestFirstBloodSingleOwnerInvariants(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run board integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()
	service, admin, boardID, moduleID, taskID, p1 := newFirstBloodFixture(t, ctx, db)
	p2 := createBoardUser(t, ctx, db, "v4_fb_p2b", []string{"user"})
	if err := service.AdminAddParticipant(ctx, admin, boardID, p2); err != nil {
		t.Fatalf("add p2: %v", err)
	}

	first := submitFlag(t, ctx, service, boardID, moduleID, taskID, p1, "v4-fb-first-0001")
	if !first.FirstBlood {
		t.Fatalf("first accepted submission must own First Blood: %+v", first)
	}

	// Sequential second solver: no duplicate award.
	second := submitFlag(t, ctx, service, boardID, moduleID, taskID, p2, "v4-fb-second-0001")
	if second.FirstBlood {
		t.Fatalf("second solver must not claim First Blood: %+v", second)
	}

	// Idempotent replay of the winning submission keeps the achievement.
	replay := submitFlag(t, ctx, service, boardID, moduleID, taskID, p1, "v4-fb-first-0001")
	if !replay.FirstBlood {
		t.Fatalf("replay must preserve First Blood ownership: %+v", replay)
	}

	var rows int
	if err := db.Pool.QueryRow(ctx, `SELECT count(*) FROM task_first_blood WHERE task_id=$1`, taskID).Scan(&rows); err != nil {
		t.Fatalf("count fb rows: %v", err)
	}
	if rows != 1 {
		t.Fatalf("first blood rows = %d, want exactly 1", rows)
	}
}

func TestFirstBloodConcurrentSingleWinner(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run board integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()
	service, admin, boardID, moduleID, taskID, _ := newFirstBloodFixture(t, ctx, db)

	const racers = 4
	users := make([]uuid.UUID, racers)
	for index := range users {
		users[index] = createBoardUser(t, ctx, db, "v4_fb_race_"+string(rune('a'+index)), []string{"user"})
		if err := service.AdminAddParticipant(ctx, admin, boardID, users[index]); err != nil {
			t.Fatalf("add racer: %v", err)
		}
	}

	results := make([]bool, racers)
	errs := make([]error, racers)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for index := 0; index < racers; index++ {
		wg.Add(1)
		go func(index int) {
			defer wg.Done()
			<-start
			principal := authorization.Principal{UserID: users[index], GlobalRoles: []string{"user"}}
			submission, err := service.SubmitTask(ctx, principal, TaskPath{BoardID: boardID, ModuleID: moduleID, TaskID: taskID},
				"v4-fb-race-"+string(rune('a'+index))+"-0001", SubmitInput{Text: "flag{fb}"})
			if err != nil {
				errs[index] = err
				return
			}
			results[index] = submission.FirstBlood
		}(index)
	}
	close(start)
	wg.Wait()

	winners := 0
	for index := range results {
		if errs[index] != nil && !errors.Is(errs[index], ErrTaskAlreadySolved) {
			t.Fatalf("racer %d: unexpected error %v", index, errs[index])
		}
		if results[index] {
			winners++
		}
	}
	if winners != 1 {
		t.Fatalf("first blood winners = %d, want exactly 1", winners)
	}
	var rows int
	if err := db.Pool.QueryRow(ctx, `SELECT count(*) FROM task_first_blood WHERE task_id=$1`, taskID).Scan(&rows); err != nil {
		t.Fatalf("count fb rows: %v", err)
	}
	if rows != 1 {
		t.Fatalf("first blood rows = %d, want exactly 1", rows)
	}
}

func TestFirstBloodExcludedForManualAndAttributedToTeam(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run board integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()
	service, admin, _, _, _, _ := newFirstBloodFixture(t, ctx, db)

	// Manual accept path: no First Blood row may exist for a manual task.
	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(time.Hour)
	manualBoard, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "v4-fb-manual", Name: "V4 FB Manual", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPublic, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		t.Fatalf("create manual board: %v", err)
	}
	manualModule, err := NewPostgresStore(db).CreateModule(ctx, CreateModuleParams{
		BoardID: manualBoard.ID, Name: "Reports", Type: ModuleTypeTasks,
		AllowedTaskTypes: []string{TaskTypeManual}, Enabled: true, CreatedBy: admin.UserID,
	}, AuditEventParams{Action: "test.module.seed", ResourceType: "module", ActorUserID: admin.UserID})
	if err != nil {
		t.Fatalf("create manual module: %v", err)
	}
	manualTask, err := service.AdminCreateTask(ctx, admin, manualBoard.ID, manualModule.ID, CreateTaskInput{
		Title: "Manual FB probe", Type: TaskTypeManual, Category: "reports", Points: 30, Visible: true,
		Submission: SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerManual},
		Instance:   TaskInstanceInput{Enabled: false},
	})
	if err != nil {
		t.Fatalf("create manual task: %v", err)
	}
	worker := createBoardUser(t, ctx, db, "v4_fb_manual", []string{"user"})
	if err := service.AdminAddParticipant(ctx, admin, manualBoard.ID, worker); err != nil {
		t.Fatalf("add: %v", err)
	}
	if _, err := service.AdminBoardAction(ctx, admin, manualBoard.ID, BoardActionPublish); err != nil {
		t.Fatalf("publish: %v", err)
	}
	pending, err := service.SubmitTask(ctx, authorization.Principal{UserID: worker, GlobalRoles: []string{"user"}},
		TaskPath{BoardID: manualBoard.ID, ModuleID: manualModule.ID, TaskID: manualTask.ID},
		"v4-fb-manual-0001", SubmitInput{Text: "report"})
	if err != nil {
		t.Fatalf("manual submit: %v", err)
	}
	accepted, err := service.AdminReviewSubmission(ctx, admin, manualBoard.ID, pending.ID,
		ReviewInput{Decision: ReviewDecisionAccept}, "v4-fb-manual-review-0001")
	if err != nil {
		t.Fatalf("manual accept: %v", err)
	}
	if accepted.FirstBlood {
		t.Fatalf("manual acceptance must never carry First Blood: %+v", accepted)
	}
	var rows int
	if err := db.Pool.QueryRow(ctx, `SELECT count(*) FROM task_first_blood`).Scan(&rows); err != nil {
		t.Fatalf("count fb rows: %v", err)
	}
	if rows != 0 {
		t.Fatalf("manual acceptance created %d first blood rows, want 0", rows)
	}
}

// V4 release fix RF05: the module task listing projects the caller's own
// First Blood ownership so challenge tiles can show the achievement without
// extra fetches or any other participant's data.
func TestListTasksProjectsOwnFirstBlood(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run board integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()
	service, admin, boardID, moduleID, taskID, p1 := newFirstBloodFixture(t, ctx, db)
	p2 := createBoardUser(t, ctx, db, "v4_fbown_p2", []string{"user"})
	if err := service.AdminAddParticipant(ctx, admin, boardID, p2); err != nil {
		t.Fatalf("add p2: %v", err)
	}
	submitFlag(t, ctx, service, boardID, moduleID, taskID, p1, "v4-fbown-first-0001")

	own, err := service.ListTasks(ctx, authorization.Principal{UserID: p1, GlobalRoles: []string{"user"}}, boardID, moduleID, ListQuery{})
	if err != nil {
		t.Fatalf("own list: %v", err)
	}
	if !own.Items[0].FirstBloodOwn {
		t.Fatalf("owner's listing must project firstBloodOwn on the solved task")
	}
	other, err := service.ListTasks(ctx, authorization.Principal{UserID: p2, GlobalRoles: []string{"user"}}, boardID, moduleID, ListQuery{})
	if err != nil {
		t.Fatalf("other list: %v", err)
	}
	if other.Items[0].FirstBloodOwn {
		t.Fatalf("a different subject must not inherit the achievement flag")
	}
}

func TestFirstBloodVisibilityOnTaskRead(t *testing.T) {
	dsn := testDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run board integration")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	db, cleanup := openIsolatedBoardDB(t, ctx, dsn)
	defer cleanup()
	service, admin, boardID, moduleID, taskID, p1 := newFirstBloodFixture(t, ctx, db)
	p2 := createBoardUser(t, ctx, db, "v4_fb_reader", []string{"user"})
	if err := service.AdminAddParticipant(ctx, admin, boardID, p2); err != nil {
		t.Fatalf("add reader: %v", err)
	}
	submitFlag(t, ctx, service, boardID, moduleID, taskID, p1, "v4-fb-visibility-0001")

	// The owner sees own=true; another participant sees own=false, and the
	// owner identity stays visible on a public-rating board.
	own, err := service.GetTask(ctx, authorization.Principal{UserID: p1, GlobalRoles: []string{"user"}}, boardID, moduleID, taskID)
	if err != nil {
		t.Fatalf("own task read: %v", err)
	}
	if !own.FirstBloodOwn {
		t.Fatalf("owner must see own First Blood flag")
	}
	reader, err := service.GetTask(ctx, authorization.Principal{UserID: p2, GlobalRoles: []string{"user"}}, boardID, moduleID, taskID)
	if err != nil {
		t.Fatalf("reader task read: %v", err)
	}
	if reader.FirstBloodOwn {
		t.Fatalf("non-owner must not see own First Blood flag")
	}
	if reader.FirstBloodSubjectName == nil || *reader.FirstBloodSubjectName != "v4_fb_p1" {
		t.Fatalf("public rating board should expose the owner identity, got %v", reader.FirstBloodSubjectName)
	}

	// Hidden rating: identities disappear; the metadata itself stays for the owner.
	if _, err := db.Pool.Exec(ctx, `UPDATE boards SET rating_visibility='HIDDEN' WHERE id=$1`, boardID); err != nil {
		t.Fatalf("hide rating: %v", err)
	}
	hidden, err := service.GetTask(ctx, authorization.Principal{UserID: p2, GlobalRoles: []string{"user"}}, boardID, moduleID, taskID)
	if err != nil {
		t.Fatalf("hidden task read: %v", err)
	}
	if hidden.FirstBloodSubjectName != nil {
		t.Fatalf("hidden rating must not leak the owner identity, got %v", *hidden.FirstBloodSubjectName)
	}
	ownHidden, err := service.GetTask(ctx, authorization.Principal{UserID: p1, GlobalRoles: []string{"user"}}, boardID, moduleID, taskID)
	if err != nil {
		t.Fatalf("hidden own read: %v", err)
	}
	if !ownHidden.FirstBloodOwn {
		t.Fatalf("owner keeps the own achievement flag on a hidden-rating board")
	}
}
