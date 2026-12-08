package http

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

func seedHTTPInventoryBoard(t *testing.T, db *postgres.DB, createdBy uuid.UUID) (uuid.UUID, uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,$2,'B2','INDIVIDUAL','OPEN','PUBLIC','ACTIVE',NOW()-INTERVAL '1 hour',NOW()+INTERVAL '1 day',$3)
	`, boardID, "b2-"+boardID.String()[:8], createdBy); err != nil {
		t.Fatalf("seed second board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks','TASKS',ARRAY['FLAG']::text[],$3)
	`, moduleID, boardID, createdBy); err != nil {
		t.Fatalf("seed second module: %v", err)
	}
	return boardID, moduleID
}

func seedHTTPInventoryInstance(t *testing.T, db *postgres.DB, boardID, moduleID, subjectID uuid.UUID, key string) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := db.Pool.Exec(context.Background(), `
		INSERT INTO instances
			(id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
		VALUES ($1,$2,$3,'TASK',$4,'USER',$5,'RUNNING',$6,NOW()+INTERVAL '1 hour')
	`, id, boardID, moduleID, uuid.New(), subjectID, key); err != nil {
		t.Fatalf("seed inventory instance: %v", err)
	}
	return id
}

func routerForUser(t *testing.T, fixture *httpTestFixture, userID uuid.UUID) *echo.Echo {
	t.Helper()
	e := echo.New()
	NewHandler(fixture.service, testAuth{userID: userID}).RegisterRoutes(e)
	return e
}

// decodeInventoryPage returns how many instances the response reported per
// board UUID plus the reported total.
func decodeInventoryPage(t *testing.T, recorder *httptest.ResponseRecorder) (map[string]int, int) {
	t.Helper()
	payload := decodeJSONMap(t, recorder)
	rawItems, ok := payload["items"].([]any)
	if !ok {
		t.Fatalf("items missing: %s", recorder.Body.String())
	}
	boards := map[string]int{}
	for _, raw := range rawItems {
		item, ok := raw.(map[string]any)
		if !ok {
			t.Fatalf("item shape: %v", raw)
		}
		board, _ := item["boardUuid"].(string)
		boards[board]++
	}
	rawTotal, _ := payload["total"].(float64)
	return boards, int(rawTotal)
}

func requireHTTPError(t *testing.T, recorder *httptest.ResponseRecorder, status int, code string) map[string]any {
	t.Helper()
	if recorder.Code != status {
		t.Fatalf("status = %d, want %d (%s)", recorder.Code, status, recorder.Body.String())
	}
	payload := decodeJSONMap(t, recorder)
	if payload["code"] != code {
		t.Fatalf("code = %v, want %s (%s)", payload["code"], code, recorder.Body.String())
	}
	return payload
}

// TestAdminInstancesInventoryAuthorizationHTTP is the HTTP regression for
// GET /api/v2/admin/instances. The unfiltered platform-wide inventory must
// answer 200 for a live global admin instead of 500 INTERNAL_ERROR, and every
// other actor must be denied without instance data leaking. Board/module
// filters keep the existing scoped staff behavior, and a module filter without
// boardUuid is a 422 validation error.
func TestAdminInstancesInventoryAuthorizationHTTP(t *testing.T) {
	fixture := newHTTPTestFixture(t, nil)
	adminRouter := fixture.router(t)
	boardB, moduleB := seedHTTPInventoryBoard(t, fixture.db, fixture.userID)
	instanceA := seedHTTPInventoryInstance(t, fixture.db, fixture.boardID, fixture.moduleID, fixture.userID, "http-inventory-a-0001")
	instanceB := seedHTTPInventoryInstance(t, fixture.db, boardB, moduleB, fixture.userID, "http-inventory-b-0001")
	adminPath := "/api/v2/admin/instances"

	t.Run("global admin unfiltered sees both instances", func(t *testing.T) {
		recorder := requestJSON(t, adminRouter, http.MethodGet, adminPath, "token", nil, nil)
		if recorder.Code != http.StatusOK {
			t.Fatalf("unfiltered admin inventory: %d %s", recorder.Code, recorder.Body.String())
		}
		boards, total := decodeInventoryPage(t, recorder)
		if total != 2 || len(boards) != 2 {
			t.Fatalf("inventory = %v total=%d, want both boards", boards, total)
		}
		if boards[fixture.boardID.String()] != 1 || boards[boardB.String()] != 1 {
			t.Fatalf("inventory boards = %v", boards)
		}
	})

	t.Run("board filters stay exact", func(t *testing.T) {
		recorder := requestJSON(t, adminRouter, http.MethodGet, adminPath+"?boardUuid="+fixture.boardID.String(), "token", nil, nil)
		if recorder.Code != http.StatusOK {
			t.Fatalf("board A inventory: %d %s", recorder.Code, recorder.Body.String())
		}
		boards, total := decodeInventoryPage(t, recorder)
		if total != 1 || boards[fixture.boardID.String()] != 1 || len(boards) != 1 {
			t.Fatalf("board A inventory = %v total=%d", boards, total)
		}
		recorder = requestJSON(t, adminRouter, http.MethodGet, adminPath+"?boardUuid="+boardB.String(), "token", nil, nil)
		if recorder.Code != http.StatusOK {
			t.Fatalf("board B inventory: %d %s", recorder.Code, recorder.Body.String())
		}
		boards, total = decodeInventoryPage(t, recorder)
		if total != 1 || boards[boardB.String()] != 1 || len(boards) != 1 {
			t.Fatalf("board B inventory = %v total=%d", boards, total)
		}
	})

	t.Run("board owner is denied globally but keeps own board", func(t *testing.T) {
		ownerID := seedHTTPUser(t, fixture.db)
		if _, err := fixture.db.Pool.Exec(context.Background(), `
			INSERT INTO board_role_bindings (board_id, user_id, role, granted_by)
			VALUES ($1,$2,'board_owner',$3)`, fixture.boardID, ownerID, fixture.userID); err != nil {
			t.Fatal(err)
		}
		ownerRouter := routerForUser(t, fixture, ownerID)

		denied := requestJSON(t, ownerRouter, http.MethodGet, adminPath, "token", nil, nil)
		payload := requireHTTPError(t, denied, http.StatusForbidden, "FORBIDDEN")
		if payload["message"] != "access denied" {
			t.Fatalf("denial message = %v", payload["message"])
		}
		body := denied.Body.String()
		if strings.Contains(body, "INTERNAL_ERROR") {
			t.Fatalf("unfiltered inventory surfaced an internal error: %s", body)
		}
		for _, leaked := range []uuid.UUID{instanceA, instanceB} {
			if strings.Contains(body, leaked.String()) {
				t.Fatalf("denied response leaked instance %s: %s", leaked, body)
			}
		}

		own := requestJSON(t, ownerRouter, http.MethodGet, adminPath+"?boardUuid="+fixture.boardID.String(), "token", nil, nil)
		if own.Code != http.StatusOK {
			t.Fatalf("own board inventory: %d %s", own.Code, own.Body.String())
		}
		boards, total := decodeInventoryPage(t, own)
		if total != 1 || boards[fixture.boardID.String()] != 1 || len(boards) != 1 {
			t.Fatalf("own board inventory = %v total=%d", boards, total)
		}

		other := requestJSON(t, ownerRouter, http.MethodGet, adminPath+"?boardUuid="+boardB.String(), "token", nil, nil)
		requireHTTPError(t, other, http.StatusForbidden, "FORBIDDEN")
	})

	t.Run("module staff cannot use the admin inventory", func(t *testing.T) {
		staffID := seedHTTPUser(t, fixture.db)
		if _, err := fixture.db.Pool.Exec(context.Background(), `
			INSERT INTO board_role_bindings (board_id, module_id, user_id, role, granted_by)
			VALUES ($1,$2,$3,'board_editor',$4)`, fixture.boardID, fixture.moduleID, staffID, fixture.userID); err != nil {
			t.Fatal(err)
		}
		staffRouter := routerForUser(t, fixture, staffID)
		requireHTTPError(t, requestJSON(t, staffRouter, http.MethodGet, adminPath, "token", nil, nil),
			http.StatusForbidden, "FORBIDDEN")
		modulePath := adminPath + "?boardUuid=" + fixture.boardID.String() + "&moduleUuid=" + fixture.moduleID.String()
		requireHTTPError(t, requestJSON(t, staffRouter, http.MethodGet, modulePath, "token", nil, nil),
			http.StatusForbidden, "FORBIDDEN")
	})

	t.Run("ordinary participant is denied", func(t *testing.T) {
		participantID := seedHTTPUser(t, fixture.db)
		if _, err := fixture.db.Pool.Exec(context.Background(), `
			INSERT INTO board_participants (board_id, user_id) VALUES ($1,$2)`, fixture.boardID, participantID); err != nil {
			t.Fatal(err)
		}
		participantRouter := routerForUser(t, fixture, participantID)
		requireHTTPError(t, requestJSON(t, participantRouter, http.MethodGet, adminPath, "token", nil, nil),
			http.StatusForbidden, "FORBIDDEN")
		requireHTTPError(t, requestJSON(t, participantRouter, http.MethodGet,
			adminPath+"?boardUuid="+fixture.boardID.String(), "token", nil, nil),
			http.StatusForbidden, "FORBIDDEN")
	})

	t.Run("anonymous is unauthenticated", func(t *testing.T) {
		request := httptest.NewRequest(http.MethodGet, adminPath, nil)
		recorder := httptest.NewRecorder()
		adminRouter.ServeHTTP(recorder, request)
		requireHTTPError(t, recorder, http.StatusUnauthorized, "UNAUTHORIZED")
	})

	t.Run("module filter without board is a validation error", func(t *testing.T) {
		recorder := requestJSON(t, adminRouter, http.MethodGet, adminPath+"?moduleUuid="+fixture.moduleID.String(), "token", nil, nil)
		payload := requireHTTPError(t, recorder, http.StatusUnprocessableEntity, "VALIDATION_FAILED")
		fieldErrors, _ := payload["fieldErrors"].([]any)
		if len(fieldErrors) != 1 {
			t.Fatalf("fieldErrors = %v", payload["fieldErrors"])
		}
		first, _ := fieldErrors[0].(map[string]any)
		if first["field"] != "moduleUuid" {
			t.Fatalf("field = %v, want moduleUuid", first["field"])
		}

		// A malformed board filter keeps pointing at its own parameter.
		recorder = requestJSON(t, adminRouter, http.MethodGet, adminPath+"?boardUuid=not-a-uuid", "token", nil, nil)
		payload = requireHTTPError(t, recorder, http.StatusUnprocessableEntity, "VALIDATION_FAILED")
		fieldErrors, _ = payload["fieldErrors"].([]any)
		first, _ = fieldErrors[0].(map[string]any)
		if first["field"] != "boardUuid" {
			t.Fatalf("field = %v, want boardUuid", first["field"])
		}
	})

	t.Run("global inventory authorization is live, not token state", func(t *testing.T) {
		// The authenticator still returns this user and token; only the live
		// role changed, so a cached/JWT-derived admin claim cannot pass.
		if _, err := fixture.db.Pool.Exec(context.Background(),
			`UPDATE users SET roles=ARRAY['user']::text[] WHERE id=$1`, fixture.userID); err != nil {
			t.Fatal(err)
		}
		requireHTTPError(t, requestJSON(t, adminRouter, http.MethodGet, adminPath, "token", nil, nil),
			http.StatusForbidden, "FORBIDDEN")
	})
}
