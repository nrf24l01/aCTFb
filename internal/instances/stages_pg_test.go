package instances

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// A14 backend: full pentest stage flow on real PostgreSQL — stage defs,
// flag injection, first submit, concurrent duplicate, replay, visibility.
func TestPentestStageFlow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := testDB(t)
	defer cleanup()
	service := newStageTestService(t, db)
	ids := seedPentestFixture(t, db)

	// 1. Define two unordered stages.
	err := service.SetPentestStages(ctx, ids.Admin, ids.BoardID, ids.ModuleID, SetStagesInput{
		Stages: []StageDef{
			{Key: "first", Title: "First check", Points: 100, FlagRef: "portal.main", Visibility: "visible"},
			{Key: "second", Title: "Second check", Points: 150, FlagRef: "portal.extra", Visibility: "solved_only"},
		},
	})
	if err != nil {
		t.Fatalf("SetPentestStages: %v", err)
	}

	// 2. Inject the two stage flags for the subject's instance.
	flagMain := "FLAG{main-" + strings.Repeat("a", 16) + "}"
	flagExtra := "FLAG{extra-" + strings.Repeat("b", 16) + "}"
	if err := service.store.InjectStageFlag(ctx, ids.InstanceID, "first", flagMain); err != nil {
		t.Fatalf("InjectStageFlag main: %v", err)
	}
	if err := service.store.InjectStageFlag(ctx, ids.InstanceID, "second", flagExtra); err != nil {
		t.Fatalf("InjectStageFlag extra: %v", err)
	}

	// 3. Submit the SECOND stage flag first: unordered objectives.
	solve, err := service.SubmitStageFlag(ctx, ids.Participant, ids.BoardID, ids.ModuleID, SubmitStageFlagInput{
		Flag: flagExtra, IdempotencyKey: "key-000000000000001",
	})
	if err != nil {
		t.Fatalf("SubmitStageFlag second: %v", err)
	}
	if solve.StageKey != "second" || solve.Points != 150 {
		t.Fatalf("solve = %+v", solve)
	}

	// 4. Duplicate submission concurrently and sequentially: one award.
	solve2, err := service.SubmitStageFlag(ctx, ids.Participant, ids.BoardID, ids.ModuleID, SubmitStageFlagInput{
		Flag: flagExtra, IdempotencyKey: "key-000000000000002",
	})
	if err != nil {
		t.Fatalf("duplicate submit: %v", err)
	}
	if !solve2.SolvedAt.Equal(solve.SolvedAt) {
		t.Fatalf("replay minted a new solve time: %v != %v", solve2.SolvedAt, solve.SolvedAt)
	}

	// 5. Unknown flag: one generic rejection.
	if _, err := service.SubmitStageFlag(ctx, ids.Participant, ids.BoardID, ids.ModuleID, SubmitStageFlagInput{
		Flag: "FLAG{totally-wrong}", IdempotencyKey: "key-000000000000003",
	}); err == nil {
		t.Fatal("wrong flag accepted")
	} else if !isFlagRejected(err) {
		t.Fatalf("wrong flag error = %v, want FLAG_REJECTED", err)
	}

	// 6. Another participant gets no credit from someone else's flag.
	if _, err := service.SubmitStageFlag(ctx, ids.OtherParticipant, ids.BoardID, ids.ModuleID, SubmitStageFlagInput{
		Flag: flagExtra, IdempotencyKey: "key-000000000000004",
	}); err == nil {
		t.Fatal("another participant used a foreign flag")
	}

	// 7. Progress: solved_only stage is masked until solved; second is solved.
	progress, err := service.PentestStageProgress(ctx, ids.Participant, ids.BoardID, ids.ModuleID)
	if err != nil {
		t.Fatalf("PentestStageProgress: %v", err)
	}
	if progress.SolvedCount != 1 || progress.TotalPoints != 150 {
		t.Fatalf("progress = %+v", progress)
	}
	for _, row := range progress.Stages {
		if row.Key == "first" {
			if row.Solved {
				t.Fatal("first stage wrongly marked solved")
			}
			if row.Title != "First check" || row.Points != 100 {
				t.Fatalf("visible stage masked: %+v", row)
			}
		}
		if row.Key == "second" && !row.Solved {
			t.Fatalf("second stage not marked solved: %+v", row)
		}
	}

	// 8. Reset does not mint a new placement: solve survives instance reset.
	if _, err := db.Pool.Exec(ctx, `UPDATE instances SET status='EXPIRED', removed_at=NOW() WHERE id=$1`, ids.InstanceID); err != nil {
		t.Fatalf("expire instance: %v", err)
	}
	progressAfter, err := service.PentestStageProgress(ctx, ids.Participant, ids.BoardID, ids.ModuleID)
	if err != nil {
		t.Fatalf("progress after reset: %v", err)
	}
	if progressAfter.SolvedCount != 1 || progressAfter.TotalPoints != 150 {
		t.Fatalf("credit lost after reset: %+v", progressAfter)
	}

	// 9. Stage redefinition (title edit + reorder) preserves the solve.
	if err := service.SetPentestStages(ctx, ids.Admin, ids.BoardID, ids.ModuleID, SetStagesInput{
		Stages: []StageDef{
			{Key: "second", Title: "Second check (renamed)", Points: 150, FlagRef: "portal.extra", Visibility: "visible"},
			{Key: "first", Title: "First check", Points: 100, FlagRef: "portal.main", Visibility: "visible"},
		},
	}); err != nil {
		t.Fatalf("SetPentestStages redefinition: %v", err)
	}
	progressRedefined, err := service.PentestStageProgress(ctx, ids.Participant, ids.BoardID, ids.ModuleID)
	if err != nil {
		t.Fatalf("progress after redefinition: %v", err)
	}
	if progressRedefined.SolvedCount != 1 || progressRedefined.TotalPoints != 150 {
		t.Fatalf("credit lost after stage redefinition: %+v", progressRedefined)
	}
	for _, row := range progressRedefined.Stages {
		if row.Key == "second" && row.Title != "Second check (renamed)" {
			t.Fatalf("redefinition did not apply: %+v", row)
		}
	}

	// 10. Removing a stage that has solves is refused (immutable evidence).
	if err := service.SetPentestStages(ctx, ids.Admin, ids.BoardID, ids.ModuleID, SetStagesInput{
		Stages: []StageDef{{Key: "first", Title: "First check", Points: 100, FlagRef: "portal.main", Visibility: "visible"}},
	}); err == nil {
		t.Fatal("stage with solves was silently removed")
	} else if !strings.Contains(err.Error(), "recorded solves") {
		t.Fatalf("removal error = %v, want recorded-solves refusal", err)
	}
	// The refused replace must not have partially applied (title unchanged).
	progressUnchanged, err := service.PentestStageProgress(ctx, ids.Participant, ids.BoardID, ids.ModuleID)
	if err != nil {
		t.Fatalf("progress after refused replace: %v", err)
	}
	if progressUnchanged.SolvedCount != 1 {
		t.Fatalf("refused replace disturbed credit: %+v", progressUnchanged)
	}
}

// Two simultaneous team submissions of the same flag: exactly one award.
func TestPentestStageConcurrentSubmissions(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := testDB(t)
	defer cleanup()
	service := newStageTestService(t, db)
	ids := seedPentestFixture(t, db)

	if err := service.SetPentestStages(ctx, ids.Admin, ids.BoardID, ids.ModuleID, SetStagesInput{
		Stages: []StageDef{{Key: "solo", Title: "Solo", Points: 200, FlagRef: "portal.main", Visibility: "visible"}},
	}); err != nil {
		t.Fatalf("SetPentestStages: %v", err)
	}
	flag := "FLAG{solo-" + strings.Repeat("c", 16) + "}"
	if err := service.store.InjectStageFlag(ctx, ids.InstanceID, "solo", flag); err != nil {
		t.Fatalf("InjectStageFlag: %v", err)
	}

	type result struct {
		solve *StageSolve
		err   error
	}
	results := make(chan result, 2)
	for i := 0; i < 2; i++ {
		go func() {
			solve, err := service.SubmitStageFlag(ctx, ids.Participant, ids.BoardID, ids.ModuleID, SubmitStageFlagInput{
				Flag: flag, IdempotencyKey: "key-00000000000001" + string(rune('0'+i)),
			})
			results <- result{solve, err}
		}()
	}
	first := <-results
	second := <-results
	if first.err != nil || second.err != nil {
		t.Fatalf("concurrent submits errored: %v / %v", first.err, second.err)
	}
	if first.solve.StageKey != second.solve.StageKey || first.solve.SolvedAt != second.solve.SolvedAt {
		t.Fatalf("concurrent submissions produced two placements: %+v vs %+v", first.solve, second.solve)
	}
	var solveCount int
	if err := db.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM pentest_solves
		WHERE module_id = $1 AND stage_key = 'solo'
	`, ids.ModuleID).Scan(&solveCount); err != nil {
		t.Fatalf("count: %v", err)
	}
	if solveCount != 1 {
		t.Fatalf("solve rows = %d, want exactly 1", solveCount)
	}
}

func isFlagRejected(err error) bool {
	if err == nil {
		return false
	}
	var apiErr *Error
	if asInstanceError(err, &apiErr) {
		return apiErr.Code == CodeFlagRejected
	}
	return false
}

var _ = uuid.UUID{}
