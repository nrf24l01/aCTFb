package boards

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/access"
	"github.com/nrf24l01/actfb/internal/authorization"
)

// matrixRow finds one ranking row by subject. It fails the test when the row is
// missing so an absent row can never be mistaken for a passing assertion.
func matrixRow(t *testing.T, matrix *ScoreboardMatrix, subjectType string, subjectID uuid.UUID) *ScoreboardMatrixRow {
	t.Helper()
	for index := range matrix.Items {
		if matrix.Items[index].Subject.Type == subjectType && matrix.Items[index].Subject.ID == subjectID {
			return &matrix.Items[index]
		}
	}
	t.Fatalf("matrix row %s:%s missing from %+v", subjectType, subjectID, matrix.Items)
	return nil
}

// matrixColumnTitles returns the returned column titles in order.
func matrixColumnTitles(matrix *ScoreboardMatrix) []string {
	titles := make([]string, 0, len(matrix.Columns))
	for _, column := range matrix.Columns {
		titles = append(titles, column.Title)
	}
	return titles
}

// canonicalScoreboard indexes the canonical scoreboard by subject key so a
// matrix row can be compared with the exact shipped ranking projection.
func canonicalScoreboard(t *testing.T, ctx context.Context, service *Service, principal authorization.Principal, boardID uuid.UUID) map[string]ScoreboardItem {
	t.Helper()
	scoreboard, err := service.GetScoreboard(ctx, principal, boardID)
	if err != nil {
		t.Fatalf("canonical scoreboard: %v", err)
	}
	index := make(map[string]ScoreboardItem, len(scoreboard.Items))
	for _, item := range scoreboard.Items {
		index[subjectKey(item.Subject)] = item
	}
	return index
}

// assertMatrixRowsMatchCanonical pins the matrix law that row score and place
// are the canonical merged board totals, never a sum of the returned cells.
func assertMatrixRowsMatchCanonical(t *testing.T, matrix *ScoreboardMatrix, canonical map[string]ScoreboardItem) {
	t.Helper()
	for _, row := range matrix.Items {
		want, ok := canonical[subjectKey(row.Subject)]
		if !ok {
			t.Fatalf("matrix row %s has no canonical row", subjectKey(row.Subject))
		}
		if row.Score != want.Score || row.Place != want.Place {
			t.Fatalf("matrix row %s = score %d place %d, canonical score %d place %d",
				subjectKey(row.Subject), row.Score, row.Place, want.Score, want.Place)
		}
	}
}

func manualTaskInput(title string, points int, visible bool) CreateTaskInput {
	return CreateTaskInput{
		Title: title, Type: TaskTypeManual, Category: "misc", Points: points, Visible: visible,
		Submission: SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerManual},
		Instance:   TaskInstanceInput{Enabled: false},
	}
}

func matrixBoardInput(slug string, mode string) CreateBoardInput {
	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(24 * time.Hour)
	return CreateBoardInput{
		Slug: slug, Name: slug, ParticipationMode: mode,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPrivate, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
	}
}

// TestScoreboardMatrixIndividualCanonicalScoresCells covers the individual
// matrix contract against real PostgreSQL: frozen accepted awards versus current
// task display points, one accepted cell per subject/task even after a rejected
// attempt, hidden tasks never becoming columns, and row score/place staying the
// canonical merged scoreboard rather than a client-side sum.
func TestScoreboardMatrixIndividualCanonicalScoresCells(t *testing.T) {
	ctx, db, service, _, cleanup := newProgressTestContext(t)
	defer cleanup()

	admin, _ := newProgressAdmin(t, ctx, db)
	alice, aliceID := newProgressUser(t, ctx, db, "matrix_alice")
	bob, bobID := newProgressUser(t, ctx, db, "matrix_bob")

	board := progressBoard(t, ctx, service, admin, matrixBoardInput("matrix-individual", ParticipationIndividual))
	moduleA := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Alpha", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag},
		Enabled: true, SortOrder: 0,
	})
	moduleM := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Manual", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeManual},
		Enabled: true, SortOrder: 1,
	})
	moduleB := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Beta", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag},
		Enabled: true, SortOrder: 2,
	})
	alphaOne := progressTask(t, ctx, service, admin, board.ID, moduleA.ID, flagTaskInput("alpha-one", 100, true))
	alphaTwo := progressTask(t, ctx, service, admin, board.ID, moduleA.ID, flagTaskInput("alpha-two", 100, true))
	progressTask(t, ctx, service, admin, board.ID, moduleA.ID, flagTaskInput("alpha-hidden", 100, false))
	manual := progressTask(t, ctx, service, admin, board.ID, moduleM.ID, manualTaskInput("alpha-manual", 100, true))
	betaOne := progressTask(t, ctx, service, admin, board.ID, moduleB.ID, flagTaskInput("beta-one", 50, true))

	publishProgressBoard(t, ctx, service, admin, board.ID)
	mustJoinBoard(t, db, service, ctx, board.ID, aliceID)
	mustJoinBoard(t, db, service, ctx, board.ID, bobID)

	path := func(moduleID, taskID uuid.UUID) TaskPath {
		return TaskPath{BoardID: board.ID, ModuleID: moduleID, TaskID: taskID}
	}
	// Alice: a wrong attempt, then the accepted answer. Only one accepted row can
	// exist per subject/task, so the cell must be a single frozen award.
	if _, err := service.SubmitTask(ctx, alice, path(moduleA.ID, alphaOne.ID), "matrix-alice-wrong-01",
		SubmitInput{Text: "flag{nope}"}); err != nil {
		t.Fatalf("alice wrong flag: %v", err)
	}
	if _, err := service.SubmitTask(ctx, alice, path(moduleA.ID, alphaOne.ID), "matrix-alice-right-01",
		SubmitInput{Text: "flag{alpha-one}"}); err != nil {
		t.Fatalf("alice accepted flag: %v", err)
	}
	if _, err := service.SubmitTask(ctx, bob, path(moduleA.ID, alphaTwo.ID), "matrix-bob-right-01",
		SubmitInput{Text: "flag{alpha-two}"}); err != nil {
		t.Fatalf("bob accepted flag: %v", err)
	}
	if _, err := service.SubmitTask(ctx, bob, path(moduleB.ID, betaOne.ID), "matrix-bob-right-02",
		SubmitInput{Text: "flag{beta-one}"}); err != nil {
		t.Fatalf("bob accepted beta flag: %v", err)
	}
	// Alice's manual report is accepted, then the frozen award is adjusted to a
	// value that differs from the current task display points. The matrix must
	// report the frozen award in the cell and the canonical board total in the
	// row, never the current display points.
	pending, err := service.SubmitTask(ctx, alice, path(moduleM.ID, manual.ID), "matrix-alice-manual-1",
		SubmitInput{Text: "manual report"})
	if err != nil {
		t.Fatalf("alice manual submit: %v", err)
	}
	if _, err := service.AdminReviewSubmission(ctx, admin, board.ID, pending.ID,
		ReviewInput{Decision: ReviewDecisionAccept}, "matrix-review-key-1"); err != nil {
		t.Fatalf("accept manual submission: %v", err)
	}
	if _, err := db.Pool.Exec(ctx,
		`UPDATE submissions SET score_awarded=40 WHERE board_id=$1 AND id=$2`, board.ID, pending.ID); err != nil {
		t.Fatalf("freeze manual award: %v", err)
	}

	matrix, err := service.GetScoreboardMatrix(ctx, alice, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("scoreboard matrix: %v", err)
	}
	if matrix.BoardID != board.ID || matrix.UpdatedAt.IsZero() {
		t.Fatalf("matrix identity = %s/%s", matrix.BoardID, matrix.UpdatedAt)
	}
	if matrix.Limit != 50 || matrix.Offset != 0 || matrix.ColumnLimit != 150 || matrix.ColumnOffset != 0 {
		t.Fatalf("matrix defaults = limit %d offset %d columnLimit %d columnOffset %d",
			matrix.Limit, matrix.Offset, matrix.ColumnLimit, matrix.ColumnOffset)
	}
	if matrix.Total != 2 || matrix.ColumnsTotal != 4 {
		t.Fatalf("matrix totals = rows %d columns %d, want 2/4 (hidden task excluded)",
			matrix.Total, matrix.ColumnsTotal)
	}

	// Column order follows the persisted module sort and the same task order the
	// participant task list uses.
	alphaTasks, err := service.ListTasks(ctx, alice, board.ID, moduleA.ID, ListQuery{Limit: 50})
	if err != nil {
		t.Fatalf("list alpha tasks: %v", err)
	}
	manualTasks, err := service.ListTasks(ctx, alice, board.ID, moduleM.ID, ListQuery{Limit: 50})
	if err != nil {
		t.Fatalf("list manual tasks: %v", err)
	}
	betaTasks, err := service.ListTasks(ctx, alice, board.ID, moduleB.ID, ListQuery{Limit: 50})
	if err != nil {
		t.Fatalf("list beta tasks: %v", err)
	}
	wantTitles := make([]string, 0, 4)
	for _, page := range []Page[Task]{alphaTasks, manualTasks, betaTasks} {
		for _, task := range page.Items {
			wantTitles = append(wantTitles, task.Title)
		}
	}
	gotTitles := matrixColumnTitles(matrix)
	if len(gotTitles) != len(wantTitles) {
		t.Fatalf("matrix columns = %v, want %v", gotTitles, wantTitles)
	}
	for index := range wantTitles {
		if gotTitles[index] != wantTitles[index] {
			t.Fatalf("matrix columns = %v, want %v", gotTitles, wantTitles)
		}
	}
	for _, column := range matrix.Columns {
		switch column.TaskID {
		case manual.ID:
			if column.Points != 100 || column.Category != "misc" || column.ModuleName != "Manual" {
				t.Fatalf("manual column = %+v", column)
			}
		case betaOne.ID:
			if column.Points != 50 || column.ModuleID != moduleB.ID {
				t.Fatalf("beta column = %+v", column)
			}
		}
	}

	aliceRow := matrixRow(t, matrix, SubjectTypeUser, aliceID)
	if aliceRow.Score != 140 || aliceRow.Place != 2 {
		t.Fatalf("alice row = score %d place %d, want 140/2", aliceRow.Score, aliceRow.Place)
	}
	if aliceRow.SolvedCount != 2 || len(aliceRow.Cells) != 2 {
		t.Fatalf("alice cells = %d solved %d, want 2/2", len(aliceRow.Cells), aliceRow.SolvedCount)
	}
	if got := aliceRow.Cells[alphaOne.ID]; got != 100 {
		t.Fatalf("alice alpha-one cell = %d, want frozen 100", got)
	}
	if got := aliceRow.Cells[manual.ID]; got != 40 {
		t.Fatalf("alice manual cell = %d, want frozen 40 (not current 100 display points)", got)
	}
	if _, solved := aliceRow.Cells[alphaTwo.ID]; solved {
		t.Fatal("alice has a cell for a task she did not solve")
	}

	bobRow := matrixRow(t, matrix, SubjectTypeUser, bobID)
	if bobRow.Score != 150 || bobRow.Place != 1 || bobRow.SolvedCount != 2 {
		t.Fatalf("bob row = score %d place %d solved %d, want 150/1/2",
			bobRow.Score, bobRow.Place, bobRow.SolvedCount)
	}
	if got := bobRow.Cells[betaOne.ID]; got != 50 {
		t.Fatalf("bob beta cell = %d, want 50", got)
	}
	// Bob's row score (150) is not the sum of the returned visible cells (150)
	// by coincidence; alice proves the distinction because her row is 140 while
	// her visible cells also total 140. The adjustment test below separates them.
	assertMatrixRowsMatchCanonical(t, matrix, canonicalScoreboard(t, ctx, service, alice, board.ID))

	// A duplicate accepted submission is impossible: the frozen award stays a
	// single row and the unique index rejects a second acceptance.
	_, err = db.Pool.Exec(ctx, `
		INSERT INTO submissions (board_id, module_id, task_id, user_id, status, score_awarded,
			idempotency_key, request_hash, subject_type, subject_id, submitted_by_user_id)
		VALUES ($1,$2,$3,$4,'ACCEPTED',100,'matrix-duplicate-01',decode(repeat('ab',32),'hex'),'USER',$4,$4)`,
		board.ID, moduleA.ID, alphaOne.ID, aliceID)
	if !isUniqueViolation(err) {
		t.Fatalf("duplicate accepted insert error = %v, want unique violation", err)
	}
	reloaded, err := service.GetScoreboardMatrix(ctx, alice, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("scoreboard matrix after duplicate attempt: %v", err)
	}
	if got := matrixRow(t, reloaded, SubjectTypeUser, aliceID).Cells[alphaOne.ID]; got != 100 {
		t.Fatalf("alpha-one cell after duplicate attempt = %d, want single 100 award", got)
	}
}

// TestScoreboardMatrixAdjustmentsAndTiePlace proves the row score and place are
// the canonical merged totals after a score adjustment, so a client summing the
// visible cells would be wrong, and that equal canonical scores share a place.
func TestScoreboardMatrixAdjustmentsAndTiePlace(t *testing.T) {
	ctx, db, service, _, cleanup := newProgressTestContext(t)
	defer cleanup()

	admin, _ := newProgressAdmin(t, ctx, db)
	alice, aliceID := newProgressUser(t, ctx, db, "matrix_adjust_alice")
	bob, bobID := newProgressUser(t, ctx, db, "matrix_adjust_bob")

	board := progressBoard(t, ctx, service, admin, matrixBoardInput("matrix-adjust", ParticipationIndividual))
	module := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Tasks", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true,
	})
	aliceTask := progressTask(t, ctx, service, admin, board.ID, module.ID, flagTaskInput("adjust-alice", 100, true))
	bobTask := progressTask(t, ctx, service, admin, board.ID, module.ID, flagTaskInput("adjust-bob", 100, true))
	publishProgressBoard(t, ctx, service, admin, board.ID)
	mustJoinBoard(t, db, service, ctx, board.ID, aliceID)
	mustJoinBoard(t, db, service, ctx, board.ID, bobID)
	for _, submission := range []struct {
		principal authorization.Principal
		taskID    uuid.UUID
		key       string
		text      string
	}{
		{alice, aliceTask.ID, "matrix-adjust-alice-1", "flag{adjust-alice}"},
		{bob, bobTask.ID, "matrix-adjust-bob-1", "flag{adjust-bob}"},
	} {
		if _, err := service.SubmitTask(ctx, submission.principal,
			TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: submission.taskID},
			submission.key, SubmitInput{Text: submission.text}); err != nil {
			t.Fatalf("submit %s: %v", submission.text, err)
		}
	}

	matrix, err := service.GetScoreboardMatrix(ctx, alice, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("scoreboard matrix: %v", err)
	}
	aliceRow := matrixRow(t, matrix, SubjectTypeUser, aliceID)
	bobRow := matrixRow(t, matrix, SubjectTypeUser, bobID)
	if aliceRow.Place != 1 || bobRow.Place != 1 {
		t.Fatalf("equal scores must share place 1, got alice %d bob %d", aliceRow.Place, bobRow.Place)
	}

	if _, err := service.AdminCreateScoreAdjustment(ctx, admin, board.ID, ScoreAdjustmentInput{
		Subject: ScoreSubject{Type: SubjectTypeUser, ID: bobID},
		Delta:   50, Reason: "matrix canonical adjustment",
	}); err != nil {
		t.Fatalf("create score adjustment: %v", err)
	}

	matrix, err = service.GetScoreboardMatrix(ctx, alice, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("scoreboard matrix after adjustment: %v", err)
	}
	aliceRow = matrixRow(t, matrix, SubjectTypeUser, aliceID)
	bobRow = matrixRow(t, matrix, SubjectTypeUser, bobID)
	if bobRow.Score != 150 || bobRow.Place != 1 {
		t.Fatalf("adjusted bob row = score %d place %d, want 150/1", bobRow.Score, bobRow.Place)
	}
	if aliceRow.Score != 100 || aliceRow.Place != 2 {
		t.Fatalf("alice row = score %d place %d, want 100/2", aliceRow.Score, aliceRow.Place)
	}
	// The visible cell still carries only the frozen accepted award: 100, never
	// the adjusted canonical 150. A client that summed cells would be wrong.
	if got := bobRow.Cells[bobTask.ID]; got != 100 {
		t.Fatalf("bob cell = %d, want frozen accepted 100", got)
	}
	assertMatrixRowsMatchCanonical(t, matrix, canonicalScoreboard(t, ctx, service, alice, board.ID))
}

// TestScoreboardMatrixTeamBoard covers TEAM semantics: ranking rows and cells are
// team subjects, a member's acceptance is the team's cell, and two teams stay
// independent.
func TestScoreboardMatrixTeamBoard(t *testing.T) {
	ctx, db, service, _, cleanup := newProgressTestContext(t)
	defer cleanup()

	admin, _ := newProgressAdmin(t, ctx, db)
	first, firstID := newProgressUser(t, ctx, db, "matrix_team_first")
	second, secondID := newProgressUser(t, ctx, db, "matrix_team_second")

	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(24 * time.Hour)
	board := progressBoard(t, ctx, service, admin, CreateBoardInput{
		Slug: "matrix-team", Name: "Matrix Team", ParticipationMode: ParticipationTeam,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPrivate, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
		TeamSettings: &TeamSettings{MinMembers: 1, MaxMembers: 2, AllowSelfCreate: true, AllowLeaveAfterStart: true},
	})
	module := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Team tasks", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true,
	})
	redTask := progressTask(t, ctx, service, admin, board.ID, module.ID, flagTaskInput("team-red", 100, true))
	blueTask := progressTask(t, ctx, service, admin, board.ID, module.ID, flagTaskInput("team-blue", 60, true))
	publishProgressBoard(t, ctx, service, admin, board.ID)
	for _, userID := range []uuid.UUID{firstID, secondID} {
		mustJoinBoard(t, db, service, ctx, board.ID, userID)
	}
	red, err := service.CreateTeam(ctx, first, board.ID, "Red Team")
	if err != nil {
		t.Fatalf("create red team: %v", err)
	}
	blue, err := service.CreateTeam(ctx, second, board.ID, "Blue Team")
	if err != nil {
		t.Fatalf("create blue team: %v", err)
	}
	if _, err := service.SubmitTask(ctx, first,
		TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: redTask.ID},
		"matrix-team-red-1", SubmitInput{Text: "flag{team-red}"}); err != nil {
		t.Fatalf("red team submit: %v", err)
	}
	if _, err := service.SubmitTask(ctx, second,
		TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: blueTask.ID},
		"matrix-team-blue-1", SubmitInput{Text: "flag{team-blue}"}); err != nil {
		t.Fatalf("blue team submit: %v", err)
	}

	matrix, err := service.GetScoreboardMatrix(ctx, first, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("team scoreboard matrix: %v", err)
	}
	if matrix.Total != 2 || matrix.ColumnsTotal != 2 {
		t.Fatalf("team matrix totals = rows %d columns %d, want 2/2", matrix.Total, matrix.ColumnsTotal)
	}
	redRow := matrixRow(t, matrix, SubjectTypeTeam, red.ID)
	blueRow := matrixRow(t, matrix, SubjectTypeTeam, blue.ID)
	if redRow.Name != "Red Team" || blueRow.Name != "Blue Team" {
		t.Fatalf("team names = %q/%q", redRow.Name, blueRow.Name)
	}
	if redRow.Score != 100 || redRow.Place != 1 || redRow.SolvedCount != 1 {
		t.Fatalf("red row = %+v", redRow)
	}
	if blueRow.Score != 60 || blueRow.Place != 2 || blueRow.SolvedCount != 1 {
		t.Fatalf("blue row = %+v", blueRow)
	}
	if got := redRow.Cells[redTask.ID]; got != 100 {
		t.Fatalf("red cell = %d, want 100", got)
	}
	if _, solved := redRow.Cells[blueTask.ID]; solved {
		t.Fatal("red team has a cell for the blue team's solve")
	}
	assertMatrixRowsMatchCanonical(t, matrix, canonicalScoreboard(t, ctx, service, first, board.ID))
}

// TestScoreboardMatrixAccessScopeAndNoMetadataLeak covers the security gates:
// live participation/access group/audience qualification of the column set, the
// unchanged hidden-rating denial, and the rule that a staff preview or unjoined
// caller reads the canonical ranking but receives no forbidden columns, cells or
// module/task metadata.
func TestScoreboardMatrixAccessScopeAndNoMetadataLeak(t *testing.T) {
	ctx, db, service, accessSvc, cleanup := newProgressTestContext(t)
	defer cleanup()

	admin, adminID := newProgressAdmin(t, ctx, db)
	player, playerID := newProgressUser(t, ctx, db, "matrix_access_player")
	outsider, outsiderID := newProgressUser(t, ctx, db, "matrix_access_outsider")
	editor, editorID := newProgressUser(t, ctx, db, "matrix_access_editor")

	group, err := accessSvc.CreateAccessGroup(ctx, admin, "matrix-access-group")
	if err != nil {
		t.Fatalf("create access group: %v", err)
	}
	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(24 * time.Hour)
	board, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "matrix-access", Name: "Matrix Access", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPrivate, AccessMode: AccessModeAudience,
		AccessGroupUUIDs: []uuid.UUID{group.ID}, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		t.Fatalf("create access board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `INSERT INTO access_group_members (group_id, user_id) VALUES ($1,$2)`,
		group.ID, playerID); err != nil {
		t.Fatalf("add group member: %v", err)
	}
	audience, err := accessSvc.CreateAudience(ctx, admin, board.ID, access.AudienceInput{Name: "Finalists"})
	if err != nil {
		t.Fatalf("create audience: %v", err)
	}
	openModule := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Open module", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag},
		Enabled: true, SortOrder: 0,
	})
	gatedModule := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Gated module", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag},
		Enabled: true, SortOrder: 1, AudienceUUIDs: []uuid.UUID{audience.ID},
	})
	openTask := progressTask(t, ctx, service, admin, board.ID, openModule.ID, flagTaskInput("open-task", 10, true))
	gatedTask := progressTask(t, ctx, service, admin, board.ID, gatedModule.ID, flagTaskInput("gated-task", 10, true))
	progressTask(t, ctx, service, admin, board.ID, openModule.ID, flagTaskInput("open-hidden", 10, false))
	publishProgressBoard(t, ctx, service, admin, board.ID)
	mustJoinBoard(t, db, service, ctx, board.ID, playerID)
	if _, err := accessSvc.AddAudienceMember(ctx, admin, board.ID, audience.ID,
		access.MemberInput{SubjectType: SubjectTypeUser, SubjectID: playerID}); err != nil {
		t.Fatalf("add audience member: %v", err)
	}
	for _, submission := range []struct {
		moduleID uuid.UUID
		taskID   uuid.UUID
		key      string
		text     string
	}{
		{openModule.ID, openTask.ID, "matrix-access-open-1", "flag{open-task}"},
		{gatedModule.ID, gatedTask.ID, "matrix-access-gated-1", "flag{gated-task}"},
	} {
		if _, err := service.SubmitTask(ctx, player,
			TaskPath{BoardID: board.ID, ModuleID: submission.moduleID, TaskID: submission.taskID},
			submission.key, SubmitInput{Text: submission.text}); err != nil {
			t.Fatalf("player submit %s: %v", submission.text, err)
		}
	}

	matrix, err := service.GetScoreboardMatrix(ctx, player, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("participant matrix: %v", err)
	}
	if matrix.ColumnsTotal != 2 {
		t.Fatalf("participant columns = %d, want 2 readable visible tasks", matrix.ColumnsTotal)
	}
	playerRow := matrixRow(t, matrix, SubjectTypeUser, playerID)
	if playerRow.SolvedCount != 2 || len(playerRow.Cells) != 2 {
		t.Fatalf("participant cells = %d/%d, want 2", len(playerRow.Cells), playerRow.SolvedCount)
	}

	// Audience removal revokes the gated module immediately: its column and cell
	// disappear from the next matrix read, and no module/task metadata survives.
	if err := accessSvc.RemoveAudienceMember(ctx, admin, board.ID, audience.ID,
		access.Subject{Type: SubjectTypeUser, ID: playerID}); err != nil {
		t.Fatalf("remove audience member: %v", err)
	}
	matrix, err = service.GetScoreboardMatrix(ctx, player, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("matrix after audience revocation: %v", err)
	}
	if matrix.ColumnsTotal != 1 || len(matrix.Columns) != 1 || matrix.Columns[0].TaskID != openTask.ID {
		t.Fatalf("revoked columns = %+v (total %d), want only the open task", matrix.Columns, matrix.ColumnsTotal)
	}
	playerRow = matrixRow(t, matrix, SubjectTypeUser, playerID)
	if _, leaked := playerRow.Cells[gatedTask.ID]; leaked {
		t.Fatal("revoked audience module cell leaked")
	}
	if playerRow.SolvedCount != 1 {
		t.Fatalf("participant solvedCount = %d, want 1 visible column", playerRow.SolvedCount)
	}
	// The canonical board score still includes the frozen award for the now
	// invisible task; the row must not be recomputed from visible cells.
	if playerRow.Score != 20 {
		t.Fatalf("participant canonical score = %d, want 20", playerRow.Score)
	}

	// A staff management preview (editor binding, never joined) reads the
	// canonical ranking but gets no columns and no cells. It is never widened to
	// the hidden tasks or to sibling module metadata.
	grantBinding(t, ctx, db, board.ID, nil, editorID, adminID, "board_editor", nil)
	editorMatrix, err := service.GetScoreboardMatrix(ctx, editor, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("staff preview matrix: %v", err)
	}
	if editorMatrix.Total != 1 || len(editorMatrix.Items) != 1 {
		t.Fatalf("staff preview rows = %d/%d, want the canonical ranking row",
			editorMatrix.Total, len(editorMatrix.Items))
	}
	if editorMatrix.ColumnsTotal != 0 || len(editorMatrix.Columns) != 0 {
		t.Fatalf("staff preview columns = %+v, want none", editorMatrix.Columns)
	}
	if editorMatrix.Items[0].SolvedCount != 0 || len(editorMatrix.Items[0].Cells) != 0 {
		t.Fatalf("staff preview cells = %+v, want none", editorMatrix.Items[0].Cells)
	}
	if editorMatrix.Items[0].Score != 20 {
		t.Fatalf("staff preview row score = %d, want canonical 20", editorMatrix.Items[0].Score)
	}

	// A joined participant whose access group was revoked keeps a management
	// preview via their scoped role: still no columns and no own cells.
	grantBinding(t, ctx, db, board.ID, nil, playerID, adminID, "board_editor", nil)
	if _, err := db.Pool.Exec(ctx, `DELETE FROM access_group_members WHERE group_id=$1 AND user_id=$2`,
		group.ID, playerID); err != nil {
		t.Fatalf("revoke group membership: %v", err)
	}
	revokedMatrix, err := service.GetScoreboardMatrix(ctx, player, board.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("revoked participant matrix: %v", err)
	}
	if len(revokedMatrix.Columns) != 0 || revokedMatrix.ColumnsTotal != 0 {
		t.Fatalf("revoked participant columns = %+v, want none", revokedMatrix.Columns)
	}
	for _, row := range revokedMatrix.Items {
		if len(row.Cells) != 0 || row.SolvedCount != 0 {
			t.Fatalf("revoked participant row %s exposed cells %+v", subjectKey(row.Subject), row.Cells)
		}
	}

	// A never-joined caller on a private board is denied outright; the matrix
	// never becomes a metadata oracle for non-participants.
	if _, err := service.GetScoreboardMatrix(ctx, outsider, board.ID, ScoreboardMatrixQuery{}); !errors.Is(err, ErrBoardAccessDenied) {
		t.Fatalf("outsider matrix error = %v, want ErrBoardAccessDenied", err)
	}

	// A PUBLIC board stays readable for an unjoined caller: canonical ranking
	// only, with an empty column set and no module/task names.
	publicStart := time.Now().UTC().Add(-time.Hour)
	publicEnd := time.Now().UTC().Add(24 * time.Hour)
	publicBoard, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "matrix-public", Name: "Matrix Public", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPublic, RatingVisibility: RatingPublic,
		StartsAt: &publicStart, EndsAt: &publicEnd,
	})
	if err != nil {
		t.Fatalf("create public board: %v", err)
	}
	publicModule := progressModule(t, ctx, service, admin, publicBoard.ID, CreateModuleInput{
		Name: "Public module", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true,
	})
	publicTask := progressTask(t, ctx, service, admin, publicBoard.ID, publicModule.ID,
		flagTaskInput("public-task", 30, true))
	publishProgressBoard(t, ctx, service, admin, publicBoard.ID)
	mustJoinBoard(t, db, service, ctx, publicBoard.ID, playerID)
	if _, err := service.SubmitTask(ctx, player,
		TaskPath{BoardID: publicBoard.ID, ModuleID: publicModule.ID, TaskID: publicTask.ID},
		"matrix-public-player-1", SubmitInput{Text: "flag{public-task}"}); err != nil {
		t.Fatalf("public board submit: %v", err)
	}
	outsiderMatrix, err := service.GetScoreboardMatrix(ctx, outsider, publicBoard.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("unjoined public matrix: %v", err)
	}
	if outsiderMatrix.Total != 1 || outsiderMatrix.Items[0].Score != 30 {
		t.Fatalf("unjoined public rows = %d/%+v, want the canonical ranking", outsiderMatrix.Total, outsiderMatrix.Items)
	}
	if len(outsiderMatrix.Columns) != 0 || outsiderMatrix.ColumnsTotal != 0 {
		t.Fatalf("unjoined public columns = %+v, want none", outsiderMatrix.Columns)
	}
	if len(outsiderMatrix.Items[0].Cells) != 0 || outsiderMatrix.Items[0].SolvedCount != 0 {
		t.Fatalf("unjoined public cells = %+v, want none", outsiderMatrix.Items[0].Cells)
	}

	// Hidden rating keeps the existing participant denial for the matrix.
	hiddenBoard, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "matrix-hidden", Name: "Matrix Hidden", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPrivate, RatingVisibility: RatingHidden,
		StartsAt: &publicStart, EndsAt: &publicEnd,
	})
	if err != nil {
		t.Fatalf("create hidden rating board: %v", err)
	}
	hiddenModule := progressModule(t, ctx, service, admin, hiddenBoard.ID, CreateModuleInput{
		Name: "Hidden module", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true,
	})
	progressTask(t, ctx, service, admin, hiddenBoard.ID, hiddenModule.ID, flagTaskInput("hidden-task", 10, true))
	publishProgressBoard(t, ctx, service, admin, hiddenBoard.ID)
	mustJoinBoard(t, db, service, ctx, hiddenBoard.ID, outsiderID)
	if _, err := service.GetScoreboardMatrix(ctx, outsider, hiddenBoard.ID, ScoreboardMatrixQuery{}); !errors.Is(err, ErrRatingHidden) {
		t.Fatalf("hidden rating matrix error = %v, want ErrRatingHidden", err)
	}
}

// TestScoreboardMatrixEmptyBoardAndPageBounds covers the empty board and both
// pagination axes: totals stay honest, pages clamp, and cells only ever describe
// the returned columns.
func TestScoreboardMatrixEmptyBoardAndPageBounds(t *testing.T) {
	ctx, db, service, _, cleanup := newProgressTestContext(t)
	defer cleanup()

	admin, _ := newProgressAdmin(t, ctx, db)
	player, playerID := newProgressUser(t, ctx, db, "matrix_page_player")
	other, otherID := newProgressUser(t, ctx, db, "matrix_page_other")

	emptyBoard := progressBoard(t, ctx, service, admin, matrixBoardInput("matrix-empty", ParticipationIndividual))
	// A published module with no tasks is the honest empty matrix: the board is
	// live and joinable, the ranking row exists, and there are no columns.
	progressModule(t, ctx, service, admin, emptyBoard.ID, CreateModuleInput{
		Name: "No tasks yet", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true,
	})
	publishProgressBoard(t, ctx, service, admin, emptyBoard.ID)
	mustJoinBoard(t, db, service, ctx, emptyBoard.ID, playerID)
	empty, err := service.GetScoreboardMatrix(ctx, player, emptyBoard.ID, ScoreboardMatrixQuery{})
	if err != nil {
		t.Fatalf("empty matrix: %v", err)
	}
	if empty.Total != 1 || empty.ColumnsTotal != 0 || len(empty.Items) != 1 || len(empty.Columns) != 0 {
		t.Fatalf("empty matrix = %+v", empty)
	}
	if empty.Items[0].SolvedCount != 0 || len(empty.Items[0].Cells) != 0 || empty.Items[0].Score != 0 {
		t.Fatalf("empty matrix row = %+v, want an explicit empty row", empty.Items[0])
	}

	board := progressBoard(t, ctx, service, admin, matrixBoardInput("matrix-pages", ParticipationIndividual))
	module := progressModule(t, ctx, service, admin, board.ID, CreateModuleInput{
		Name: "Paged", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true,
	})
	tasks := make([]*Task, 0, 5)
	for index := 0; index < 5; index++ {
		tasks = append(tasks, progressTask(t, ctx, service, admin, board.ID, module.ID,
			flagTaskInput("page-task-"+string(rune('a'+index)), 10, true)))
	}
	publishProgressBoard(t, ctx, service, admin, board.ID)
	for _, userID := range []uuid.UUID{playerID, otherID} {
		mustJoinBoard(t, db, service, ctx, board.ID, userID)
	}
	// The player solves every task, the other subject solves the first two.
	for index, task := range tasks {
		if _, err := service.SubmitTask(ctx, player,
			TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: task.ID},
			"matrix-pages-player-"+string(rune('a'+index)), SubmitInput{Text: "flag{" + task.Title + "}"}); err != nil {
			t.Fatalf("player submit %s: %v", task.Title, err)
		}
	}
	for index := 0; index < 2; index++ {
		if _, err := service.SubmitTask(ctx, other,
			TaskPath{BoardID: board.ID, ModuleID: module.ID, TaskID: tasks[index].ID},
			"matrix-pages-other-"+string(rune('a'+index)), SubmitInput{Text: "flag{" + tasks[index].Title + "}"}); err != nil {
			t.Fatalf("other submit %s: %v", tasks[index].Title, err)
		}
	}

	paged, err := service.GetScoreboardMatrix(ctx, player, board.ID, ScoreboardMatrixQuery{
		Limit: 1, Offset: 0, ColumnLimit: 2, ColumnOffset: 1,
	})
	if err != nil {
		t.Fatalf("paged matrix: %v", err)
	}
	if paged.Total != 2 || len(paged.Items) != 1 {
		t.Fatalf("paged rows = %d/%d, want 2/1", paged.Total, len(paged.Items))
	}
	if paged.ColumnsTotal != 5 || len(paged.Columns) != 2 {
		t.Fatalf("paged columns = %d/%d, want 5 total / 2 returned", paged.ColumnsTotal, len(paged.Columns))
	}
	if paged.Columns[0].TaskID != tasks[1].ID || paged.Columns[1].TaskID != tasks[2].ID {
		t.Fatalf("column page = %+v, want the second and third task", paged.Columns)
	}
	if paged.Limit != 1 || paged.Offset != 0 || paged.ColumnLimit != 2 || paged.ColumnOffset != 1 {
		t.Fatalf("paged echo = %d/%d/%d/%d", paged.Limit, paged.Offset, paged.ColumnLimit, paged.ColumnOffset)
	}
	topRow := paged.Items[0]
	if topRow.SolvedCount != 2 || len(topRow.Cells) != 2 {
		t.Fatalf("paged solved count = %d cells %d, want only the 2 returned columns",
			topRow.SolvedCount, len(topRow.Cells))
	}
	if _, returned := topRow.Cells[tasks[0].ID]; returned {
		t.Fatal("cell leaked a column outside the returned page")
	}
	if topRow.Score != 50 {
		t.Fatalf("paged row score = %d, want the canonical 50", topRow.Score)
	}

	secondPage, err := service.GetScoreboardMatrix(ctx, player, board.ID, ScoreboardMatrixQuery{
		Limit: 1, Offset: 1, ColumnLimit: 2, ColumnOffset: 4,
	})
	if err != nil {
		t.Fatalf("second row page: %v", err)
	}
	if len(secondPage.Items) != 1 || secondPage.Items[0].Subject.ID != otherID {
		t.Fatalf("second row page = %+v, want the other subject", secondPage.Items)
	}
	if len(secondPage.Items[0].Cells) != 0 || secondPage.Items[0].SolvedCount != 0 {
		t.Fatalf("second row page cells = %+v, want none for the fifth column", secondPage.Items[0].Cells)
	}

	beyond, err := service.GetScoreboardMatrix(ctx, player, board.ID, ScoreboardMatrixQuery{
		Offset: 10, ColumnOffset: 10,
	})
	if err != nil {
		t.Fatalf("beyond-range matrix: %v", err)
	}
	if len(beyond.Items) != 0 || len(beyond.Columns) != 0 || beyond.Total != 2 || beyond.ColumnsTotal != 5 {
		t.Fatalf("beyond-range matrix = %+v", beyond)
	}
}

// benchmarkMatrixFixture builds one disposable board with subjects×tasks
// accepted cells using direct SQL so the measured call is the read path only.
func benchmarkMatrixFixture(b *testing.B, subjects, tasks int) (*Service, authorization.Principal, uuid.UUID, func()) {
	b.Helper()
	dsn := testDSN()
	if dsn == "" {
		b.Skip("set ACTFB_TEST_POSTGRES_DSN to run the scoreboard matrix benchmark")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	db, cleanup := openIsolatedBoardDB(b, ctx, dsn)
	service := newAccessModeService(b, ctx, db)
	adminID := createBoardUser(b, ctx, db, "matrix_bench_admin", []string{"admin"})
	admin := authorization.Principal{UserID: adminID, GlobalRoles: []string{"admin"}}
	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(24 * time.Hour)
	board, err := service.AdminCreateBoard(ctx, admin, CreateBoardInput{
		Slug: "matrix-bench", Name: "Matrix Bench", ParticipationMode: ParticipationIndividual,
		RegistrationMode: RegistrationOpen, Visibility: VisibilityPrivate, RatingVisibility: RatingPublic,
		StartsAt: &start, EndsAt: &end,
	})
	if err != nil {
		b.Fatalf("create benchmark board: %v", err)
	}
	module, err := service.AdminCreateModule(ctx, admin, board.ID, CreateModuleInput{
		Name: "Bench", Type: ModuleTypeTasks, AllowedTaskTypes: []string{TaskTypeFlag}, Enabled: true,
	})
	if err != nil {
		b.Fatalf("create benchmark module: %v", err)
	}
	taskIDs := make([]uuid.UUID, 0, tasks)
	for index := 0; index < tasks; index++ {
		task, err := service.AdminCreateTask(ctx, admin, board.ID, module.ID, CreateTaskInput{
			Title: "bench-task-" + uuid.NewString()[:8], Type: TaskTypeFlag, Category: "bench",
			Points: 10, Visible: true,
			Submission:      SubmissionPolicyInput{Mode: SubmissionModeText, Checker: SubmissionCheckerAutomatic},
			AcceptedAnswers: []string{"flag{bench-" + uuid.NewString()[:8] + "}"},
			Instance:        TaskInstanceInput{Enabled: false},
		})
		if err != nil {
			b.Fatalf("create benchmark task: %v", err)
		}
		taskIDs = append(taskIDs, task.ID)
	}
	if _, err := service.AdminBoardAction(ctx, admin, board.ID, BoardActionPublish); err != nil {
		b.Fatalf("publish benchmark board: %v", err)
	}
	subjectIDs := make([]uuid.UUID, 0, subjects)
	for index := 0; index < subjects; index++ {
		subjectIDs = append(subjectIDs, createBoardUser(b, ctx, db, "matrix_bench_user_"+uuid.NewString()[:8], []string{"user"}))
	}
	// Direct inserts keep the fixture cheap: participants, then a bounded slice
	// of accepted cells per subject (30 of 150 tasks), mirroring a real board.
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO board_participants (board_id, user_id)
		SELECT $1, unnest($2::uuid[])`, board.ID, subjectIDs); err != nil {
		b.Fatalf("seed benchmark participants: %v", err)
	}
	perSubject := tasks / 5
	if perSubject < 1 {
		perSubject = 1
	}
	insertSQL := `
		INSERT INTO submissions (board_id, module_id, task_id, user_id, status, score_awarded,
			idempotency_key, request_hash, subject_type, subject_id, submitted_by_user_id)
		SELECT $1, $2, t.task_id, $3, 'ACCEPTED', 10,
			'matrix-bench-' || substr(md5(($3::uuid)::text || t.task_id::text), 1, 20),
			decode(repeat('cd',32),'hex'), 'USER', $3, $3
		FROM unnest($4::uuid[]) AS t(task_id)`
	for _, userID := range subjectIDs {
		if _, err := db.Pool.Exec(ctx, insertSQL, board.ID, module.ID, userID, taskIDs[:perSubject]); err != nil {
			b.Fatalf("seed benchmark cells: %v", err)
		}
	}
	principal := authorization.Principal{UserID: subjectIDs[0], GlobalRoles: []string{"user"}}
	return service, principal, board.ID, func() {
		cleanup()
		cancel()
	}
}

func benchmarkScoreboardMatrix(b *testing.B, subjects, tasks int) {
	service, principal, boardID, cleanup := benchmarkMatrixFixture(b, subjects, tasks)
	defer cleanup()
	ctx := context.Background()
	matrix, err := service.GetScoreboardMatrix(ctx, principal, boardID, ScoreboardMatrixQuery{})
	if err != nil {
		b.Fatalf("warm-up matrix: %v", err)
	}
	if matrix.Total != subjects || matrix.ColumnsTotal != tasks {
		b.Fatalf("benchmark fixture rows/columns = %d/%d, want %d/%d",
			matrix.Total, matrix.ColumnsTotal, subjects, tasks)
	}
	b.ResetTimer()
	for index := 0; index < b.N; index++ {
		if _, err := service.GetScoreboardMatrix(ctx, principal, boardID, ScoreboardMatrixQuery{}); err != nil {
			b.Fatalf("matrix read: %v", err)
		}
	}
}

func BenchmarkScoreboardMatrix100x150(b *testing.B) { benchmarkScoreboardMatrix(b, 100, 150) }

func BenchmarkScoreboardMatrix500x150(b *testing.B) { benchmarkScoreboardMatrix(b, 500, 150) }
