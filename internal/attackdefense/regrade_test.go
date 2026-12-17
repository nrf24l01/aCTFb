package attackdefense

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// A17: publish a corrected suite, recheck the same commit, preview the score
// delta, apply exactly once, replay the application, reverse it.
func TestRegradeLifecycle(t *testing.T) {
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

	adminID := seedAdminWithRole(t, ctx, db)
	userA := seedADUser(t, ctx, db, "st-a")
	userB := seedADUser(t, ctx, db, "st-b")
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'regrade','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, adminID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Course','ATTACK_DEFENSE',ARRAY['EXPLOIT','PATCH']::text[],$3)
	`, moduleID, boardID, adminID); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO integrations (category, type, kind, driver, name, base_url, settings, publication_policy, status, created_by)
		VALUES ('GIT','GITEA',NULL,NULL,'seed-git','http://127.0.0.1:1','{}','{}','UNKNOWN',$1)
	`, adminID); err != nil {
		t.Fatalf("seed integration: %v", err)
	}
	// Two vulnerabilities with points that the corrected suite changes.
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO ad_vulnerabilities (module_id, key, title, exploit_points, patch_points, exploit_test_selector, patch_test_selector)
		VALUES
		 ($1,'v1','One',100,50,'TestV1Exploit','TestV1Patch'),
		 ($1,'v2','Two',200,80,'TestV2Exploit','TestV2Patch')
	`, moduleID); err != nil {
		t.Fatalf("seed vulnerabilities: %v", err)
	}

	// Pre-existing awards: A earned exploit v1, B earned exploit v2. Awards
	// reference runs, so seed one run per award (run_id is NOT NULL).
	seedAward := func(user uuid.UUID, key string) {
		assignmentID := uuid.New()
		if _, err := db.Pool.Exec(ctx, `
			INSERT INTO ad_repository_assignments (id, module_id, subject_type, subject_id,
				source_integration_id, source_repository, source_branch,
				exploit_integration_id, exploit_repository, exploit_branch, created_by)
			VALUES ($1,$2,'USER',$3,(SELECT id FROM integrations LIMIT 1),$5,'main',
				(SELECT id FROM integrations LIMIT 1),$6,'main',$4)
			ON CONFLICT (module_id, subject_type, subject_id) DO NOTHING
		`, assignmentID, moduleID, user, adminID, "seed/src/"+user.String(), "seed/exp/"+user.String()); err != nil {
			t.Fatalf("seed assignment: %v", err)
		}
		runID := uuid.New()
		if _, err := db.Pool.Exec(ctx, `
			INSERT INTO ad_runs (id, module_id, repository_assignment_id, subject_type, subject_id,
				kind, commit_sha, status, requested_by, provider_delivery_id)
			VALUES ($1,$2,$3,'USER',$4,'EXPLOIT',$5,'PASSED',$6,$7)
		`, runID, moduleID, assignmentID, user, strings.Repeat("ab", 20), adminID, "seed-"+uuid.NewString()); err != nil {
			t.Fatalf("seed run: %v", err)
		}
		if _, err := db.Pool.Exec(ctx, `
			INSERT INTO ad_awards (module_id, subject_type, subject_id, vulnerability_id, kind, points, run_id)
			VALUES ($1,'USER',$2,(SELECT id FROM ad_vulnerabilities WHERE module_id=$1 AND key=$3),'EXPLOIT',100,$4)
		`, moduleID, user, key, runID); err != nil {
			t.Fatalf("seed award: %v", err)
		}
	}
	seedAward(userA, "v1")
	seedAward(userB, "v2")

	admin := authorization.Principal{UserID: adminID}

	// 1. Dry-run preview: recalculates deltas without awarding anything.
	preview, err := service.PreviewRegrade(ctx, admin, moduleID, RegradeScope{
		CorrectedPoints: map[string]int{"v1": 150, "v2": 60}, // exploit corrections
	}, nil)
	if err != nil {
		t.Fatalf("PreviewRegrade: %v", err)
	}
	if len(preview.Deltas) != 2 {
		t.Fatalf("deltas = %d, want 2", len(preview.Deltas))
	}
	var deltaA, deltaB int
	for _, d := range preview.Deltas {
		switch d.SubjectID {
		case userA:
			deltaA = d.NewPoints - d.OldPoints // v1 100→150 = +50
		case userB:
			deltaB = d.NewPoints - d.OldPoints // v2 100→60 = -40
		}
	}
	if deltaA != 50 || deltaB != -40 {
		t.Fatalf("deltas A=%d B=%d, want +50/-40", deltaA, deltaB)
	}
	// No award changed during the preview.
	if awardsChanged(t, ctx, db, moduleID) {
		t.Fatal("preview mutated awards")
	}

	// 2. Apply once.
	batch, err := service.ApplyRegrade(ctx, admin, moduleID, RegradeScope{
		CorrectedPoints: map[string]int{"v1": 150, "v2": 60},
	}, "corrected suite", nil)
	if err != nil {
		t.Fatalf("ApplyRegrade: %v", err)
	}
	if batch.Status != "APPLIED" {
		t.Fatalf("batch status = %s", batch.Status)
	}
	// Awards now reflect the corrected points.
	if !hasAwardPoints(t, ctx, db, moduleID, userA, "v1", 150) {
		t.Fatal("award A not corrected to 150")
	}
	if !hasAwardPoints(t, ctx, db, moduleID, userB, "v2", 60) {
		t.Fatal("award B not corrected to 60")
	}

	// 3. Replaying the application is a no-op, never a double delta.
	replay, err := service.ApplyRegrade(ctx, admin, moduleID, RegradeScope{
		CorrectedPoints: map[string]int{"v1": 150, "v2": 60},
	}, "corrected suite", &batch.ID)
	if err != nil {
		t.Fatalf("replay: %v", err)
	}
	if replay.ID != batch.ID {
		t.Fatalf("replay minted a new batch: %s vs %s", replay.ID, batch.ID)
	}
	if !hasAwardPoints(t, ctx, db, moduleID, userA, "v1", 150) {
		t.Fatal("replay double-applied the delta")
	}

	// 4. Reverse with a compensating revision; a reason is required.
	if err := service.ReverseRegrade(ctx, admin, batch.ID, ""); err == nil {
		t.Fatal("reversal without a reason accepted")
	}
	if err := service.ReverseRegrade(ctx, admin, batch.ID, "suite was wrong again"); err != nil {
		t.Fatalf("ReverseRegrade: %v", err)
	}
	if !hasAwardPoints(t, ctx, db, moduleID, userA, "v1", 100) {
		t.Fatal("reversal did not restore the original points")
	}

	// 5. A regrade for a foreign module is not visible.
	foreign := authorization.Principal{UserID: uuid.New()}
	if _, err := service.PreviewRegrade(ctx, foreign, moduleID, RegradeScope{
		CorrectedPoints: map[string]int{"v1": 10},
	}, nil); err == nil {
		t.Fatal("foreign staff preview succeeded")
	}
}

func awardsChanged(t *testing.T, ctx contextContext, db dbHandleA, moduleID uuid.UUID) bool {
	t.Helper()
	var count int
	if err := db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM ad_awards WHERE module_id = $1 AND points NOT IN (100)`, moduleID).Scan(&count); err != nil {
		t.Fatalf("count: %v", err)
	}
	return count > 0
}

func hasAwardPoints(t *testing.T, ctx contextContext, db dbHandleA, moduleID, userID uuid.UUID, key string, points int) bool {
	t.Helper()
	var actual int
	err := db.Pool.QueryRow(ctx, `
		SELECT a.points FROM ad_awards a
		JOIN ad_vulnerabilities v ON v.id = a.vulnerability_id
		WHERE a.module_id = $1 AND a.subject_id = $2 AND v.key = $3
	`, moduleID, userID, key).Scan(&actual)
	if err != nil {
		return false
	}
	return actual == points
}

type contextContext = context.Context
type dbHandleA = *postgres.DB

// seedAdminWithRole inserts a user with the admin role so the staff
// authorization path (module.tasks.manage via platform role) allows regrades.
func seedAdminWithRole(t *testing.T, ctx context.Context, db *postgres.DB) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, roles, email_verified)
		VALUES ($1,$2,$3,'x',ARRAY['admin']::text[],true)
	`, id, "regrade-admin-"+uuid.NewString()[:8], "regrade-admin-"+uuid.NewString()[:8]+"@example.test"); err != nil {
		t.Fatal(err)
	}
	return id
}
