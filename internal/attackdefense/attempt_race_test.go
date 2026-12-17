package attackdefense

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// Review Important 3: two concurrent dispatches with DIFFERENT keys must not
// compute the same attempt_no. The assignment row must serialize the numbering.
func TestPersonalAttemptNumberingUnderDistinctKeyRace(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := openADTestDB(t)
	defer cleanup()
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
		VALUES ($1,'race-a','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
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
	assignment, err := service.EnsurePersonalAssignment(ctx, student, moduleID)
	if err != nil {
		t.Fatalf("ensure: %v", err)
	}
	head := strings.Repeat("ef", 20)
	if _, err := db.Pool.Exec(ctx, `UPDATE ad_personal_assignments SET head_sha = $2 WHERE id = $1`, assignment.ID, head); err != nil {
		t.Fatalf("set head: %v", err)
	}

	// Two distinct keys racing on the same assignment.
	const racers = 6
	var wg sync.WaitGroup
	started := make(chan *PersonalRunStarted, racers)
	errs := make(chan error, racers)
	for i := 0; i < racers; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			run, err := service.StartPersonalRun(ctx, student, moduleID, PersonalRunRequest{
				ExpectedCommitSHA: head,
				IdempotencyKey:    "race-key-000000000" + string(rune('0'+n)) + string(rune('a'+n)),
			})
			if err != nil {
				errs <- err
				return
			}
			started <- run
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("racer failed: %v", err)
	}
	numbers := map[int]bool{}
	for i := 0; i < racers; i++ {
		run := <-started
		if run.Replay {
			t.Fatalf("fresh key replayed: %+v", run)
		}
		if numbers[run.AttemptNo] {
			t.Fatalf("duplicate attempt_no %d handed to two runs", run.AttemptNo)
		}
		numbers[run.AttemptNo] = true
	}
	for n := 1; n <= racers; n++ {
		if !numbers[n] {
			t.Fatalf("attempt numbers not contiguous 1..%d: %v", racers, numbers)
		}
	}
}
