package http

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/attackdefense"
	"github.com/nrf24l01/actfb/internal/users"
)

type personalFakeAuth struct{ user *users.User }

func (f personalFakeAuth) AuthenticateAccessToken(context.Context, string) (*users.User, users.AuthContext, error) {
	return f.user, users.AuthContext{}, nil
}

// Personal A+D HTTP: assignment ensure/get (with bare-repository creation),
// one-time token issue/revoke, and manual run dispatch — the routes the
// participant UI calls.
func TestPersonalADRoutes(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openPersonalTestDB(t, ctx)
	store, err := attackdefense.NewStore(db)
	if err != nil {
		t.Fatalf("NewStore: %v", err)
	}
	service, err := attackdefense.NewService(db, nil, nil, attackdefense.WithStore(store))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	gitRoot := t.TempDir()
	gitService := attackdefense.NewGitService(store, gitRoot)

	adminID := seedPersonalUser(t, ctx, db, "admin")
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'p-http','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, adminID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Course','ATTACK_DEFENSE',ARRAY['EXPLOIT','PATCH']::text[],$3)
	`, moduleID, boardID, adminID); err != nil {
		t.Fatalf("seed module: %v", err)
	}

	studentID := seedPersonalUser(t, ctx, db, "student")
	if _, err := db.Pool.Exec(ctx, `INSERT INTO board_participants (board_id,user_id) VALUES ($1,$2)`, boardID, studentID); err != nil {
		t.Fatalf("seed participant: %v", err)
	}
	e := echo.New()
	handler := NewHandler(service, personalFakeAuth{user: &users.User{ID: studentID}})
	handler.RegisterRoutes(e)
	RegisterPersonalRoutes(e, service, gitService, personalFakeAuth{user: &users.User{ID: studentID}})

	do := func(method, path string, body any) (*httptest.ResponseRecorder, map[string]any) {
		var reader *strings.Reader
		if body != nil {
			raw, _ := json.Marshal(body)
			reader = strings.NewReader(string(raw))
		} else {
			reader = strings.NewReader("")
		}
		req := httptest.NewRequest(method, path, reader)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", "Bearer test-token")
		req.Header.Set("Idempotency-Key", "key-0000000000000001")
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		out := map[string]any{}
		if rec.Body.Len() > 0 {
			_ = json.Unmarshal(rec.Body.Bytes(), &out)
		}
		return rec, out
	}

	base := "/api/v2/modules/" + moduleID.String() + "/attack-defense/personal"

	// 1. Ensure (first open) creates the assignment and the bare repository.
	rec, body := do(http.MethodPost, base+"/assignment", nil)
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("ensure status = %d body=%v", rec.Code, body)
	}
	repoID, _ := body["repoId"].(string)
	if repoID == "" {
		t.Fatalf("missing repoId: %v", body)
	}
	if err := gitService.RepoDirExists(repoID); err != nil {
		t.Fatalf("bare repository not created: %v", err)
	}

	// 2. Get returns the same assignment.
	rec, body2 := do(http.MethodGet, base+"/assignment", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("get status = %d", rec.Code)
	}
	if body2["repoId"] != repoID {
		t.Fatalf("get repoId = %v, want %s", body2["repoId"], repoID)
	}

	// 3. Token issue returns the plaintext exactly once.
	rec, tok := do(http.MethodPost, base+"/repository-tokens", map[string]any{"ttlHours": 1})
	if rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("token status = %d body=%v", rec.Code, tok)
	}
	token, _ := tok["token"].(string)
	tokenID, _ := tok["tokenId"].(string)
	if token == "" || tokenID == "" {
		t.Fatalf("token issue = %v", tok)
	}

	// 4. Token authenticates against the Git backend.
	if _, err := store.PersonalTokenAuth(ctx, token); err != nil {
		t.Fatalf("token auth: %v", err)
	}

	// 5. Revoke stops it immediately.
	rec, _ = do(http.MethodDelete, base+"/repository-tokens/"+tokenID, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("revoke status = %d", rec.Code)
	}
	if _, err := store.PersonalTokenAuth(ctx, token); err == nil {
		t.Fatal("revoked token still authenticates")
	}

	// 6. Run dispatch with the exact head.
	head := strings.Repeat("ab", 20)
	if _, err := db.Pool.Exec(ctx, `UPDATE ad_personal_assignments SET head_sha = $2 WHERE repo_id = $1`, repoID, head); err != nil {
		t.Fatalf("set head: %v", err)
	}
	rec, run := do(http.MethodPost, base+"/runs", map[string]any{"expectedCommitSha": head})
	if rec.Code != http.StatusAccepted && rec.Code != http.StatusCreated {
		t.Fatalf("run status = %d body=%v", rec.Code, run)
	}
	if run["pinnedCommit"] != head {
		t.Fatalf("run = %v", run)
	}

	// 7. Anonymous access to the assignment routes is denied.
	anon := echo.New()
	NewHandler(service, personalFakeAuth{user: nil}).RegisterRoutes(anon)
	RegisterPersonalRoutes(anon, service, gitService, personalFakeAuth{user: nil})
	rec2 := httptest.NewRecorder()
	anon.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, base+"/assignment", nil))
	if rec2.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous assignment status = %d, want 401", rec2.Code)
	}
}
