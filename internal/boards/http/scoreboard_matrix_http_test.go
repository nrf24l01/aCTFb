package http

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"testing"
	"time"

	"github.com/go-openapi/strfmt"

	"github.com/nrf24l01/actfb/internal/access"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/boards"
	"github.com/nrf24l01/actfb/internal/config"
	oapimodels "github.com/nrf24l01/actfb/internal/generated/openapi/models"
	"github.com/nrf24l01/actfb/internal/httpapi"
	"github.com/nrf24l01/actfb/internal/platform/ratelimit"
	"github.com/nrf24l01/actfb/internal/users"
)

// TestScoreboardMatrixHTTP exercises the real Echo route and generated models:
// the documented query bounds and 422 envelope, the unchanged 401/403 gates, the
// sparse cell shape, and the rule that a staff preview reads the canonical
// ranking without receiving columns or cells.
func TestScoreboardMatrixHTTP(t *testing.T) {
	dsn := httpTestDSN()
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run the scoreboard matrix HTTP test")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := openHTTPTestDB(t, ctx, dsn)
	defer cleanup()

	cfg := &config.Config{
		JWT: config.JWTConfig{
			Access:  config.JWTTokenConfig{Secret: "matrix-http-access-secret", Expiry: 900},
			Refresh: config.JWTTokenConfig{Secret: "matrix-http-refresh-secret", Expiry: 3600},
		},
		Argon2id: config.Argon2idConfig{Time: 1, Memory: 8 * 1024, Threads: 1, KeyLen: 32},
	}
	userService := users.NewUserService(db, cfg, nil, nil)
	authz := authorization.NewAuthorizer(db)
	service := boards.NewService(boards.NewPostgresStore(db), authz, boards.SystemClock{},
		ratelimit.NewMemoryLimiter(1024),
		boards.WithArgon2Config(cfg.Argon2id),
		boards.WithIdempotencySecret("matrix-http-idempotency-secret"),
		boards.WithAccessPolicy(access.NewService(db, authz)))
	router := httpapi.NewRouter(slog.New(slog.NewTextHandler(io.Discard, nil)), func(context.Context) error { return nil })
	NewHandler(service, userService).RegisterRoutes(router)

	adminUser, adminToken := registerHTTPUser(t, ctx, userService, db, "matrix_http_admin", true)
	_, playerToken := registerHTTPUser(t, ctx, userService, db, "matrix_http_player", false)
	_, staffToken := registerHTTPUser(t, ctx, userService, db, "matrix_http_staff", false)
	_, outsiderToken := registerHTTPUser(t, ctx, userService, db, "matrix_http_outsider", false)

	start := time.Now().UTC().Add(-time.Hour)
	end := time.Now().UTC().Add(24 * time.Hour)
	board := decode[oapimodels.Board](t, doJSON(t, router, http.MethodPost, "/api/v2/admin/boards", adminToken, map[string]any{
		"slug": "matrix-http", "name": "Matrix HTTP", "participationMode": "INDIVIDUAL",
		"registrationMode": "OPEN", "visibility": "PRIVATE",
		"startsAt": start, "endsAt": end, "rating": map[string]any{"visibility": "PUBLIC"},
	}, nil, http.StatusCreated), http.StatusCreated)
	boardID := string(*board.UUID)
	module := decode[oapimodels.AdminModule](t, doJSON(t, router, http.MethodPost,
		"/api/v2/admin/boards/"+boardID+"/modules", adminToken, map[string]any{
			"name": "Tasks", "type": "TASKS", "allowedTaskTypes": []string{"FLAG"}, "enabled": true,
		}, nil, http.StatusCreated), http.StatusCreated)
	moduleID := string(*module.UUID)
	firstTask := decode[oapimodels.AdminTask](t, doJSON(t, router, http.MethodPost,
		"/api/v2/admin/boards/"+boardID+"/modules/"+moduleID+"/tasks", adminToken, map[string]any{
			"title": "First", "type": "FLAG", "category": "web", "description": "",
			"points": 10, "visible": true,
			"submission":      map[string]any{"mode": "TEXT", "checker": "AUTOMATIC"},
			"acceptedAnswers": []string{"flag{matrix-http-first}"},
			"instance":        map[string]any{"enabled": false},
		}, nil, http.StatusCreated), http.StatusCreated)
	firstTaskID := string(*firstTask.UUID)
	secondTask := decode[oapimodels.AdminTask](t, doJSON(t, router, http.MethodPost,
		"/api/v2/admin/boards/"+boardID+"/modules/"+moduleID+"/tasks", adminToken, map[string]any{
			"title": "Second", "type": "FLAG", "category": "web", "description": "",
			"points": 20, "visible": true,
			"submission":      map[string]any{"mode": "TEXT", "checker": "AUTOMATIC"},
			"acceptedAnswers": []string{"flag{matrix-http-second}"},
			"instance":        map[string]any{"enabled": false},
		}, nil, http.StatusCreated), http.StatusCreated)
	secondTaskID := string(*secondTask.UUID)
	doJSON(t, router, http.MethodPost, "/api/v2/admin/boards/"+boardID+"/actions", adminToken,
		map[string]any{"action": "PUBLISH"}, nil, http.StatusOK)
	doJSON(t, router, http.MethodPost, "/api/v2/boards/"+boardID+"/join", playerToken,
		map[string]any{"code": issueJoinCode(t, router, boardID, adminToken)}, nil, http.StatusOK)
	doJSON(t, router, http.MethodPost,
		"/api/v2/boards/"+boardID+"/modules/"+moduleID+"/tasks/"+firstTaskID+"/submissions", playerToken,
		map[string]any{"text": "flag{matrix-http-first}"},
		map[string]string{"Idempotency-Key": "matrix-http-accept-1"}, http.StatusOK)

	matrixPath := "/api/v2/boards/" + boardID + "/scoreboard/matrix"
	body := doJSON(t, router, http.MethodGet, matrixPath, playerToken, nil, nil, http.StatusOK)
	matrix := decode[oapimodels.ScoreboardMatrixResponse](t, body, http.StatusOK)
	if err := matrix.Validate(strfmt.Default); err != nil {
		t.Fatalf("matrix response Validate: %v: %s", err, string(body))
	}
	validateRawAgainstSchema(t, "ScoreboardMatrixResponse", body)
	if string(*matrix.BoardUUID) != boardID {
		t.Fatalf("matrix boardUuid = %s, want %s", *matrix.BoardUUID, boardID)
	}
	if *matrix.Limit != 50 || *matrix.Offset != 0 || *matrix.ColumnLimit != 150 || *matrix.ColumnOffset != 0 {
		t.Fatalf("matrix defaults = %d/%d/%d/%d", *matrix.Limit, *matrix.Offset,
			*matrix.ColumnLimit, *matrix.ColumnOffset)
	}
	if *matrix.Total != 1 || *matrix.ColumnsTotal != 2 || len(matrix.Items) != 1 || len(matrix.Columns) != 2 {
		t.Fatalf("matrix totals = rows %d columns %d len %d/%d", *matrix.Total, *matrix.ColumnsTotal,
			len(matrix.Items), len(matrix.Columns))
	}
	if *matrix.ScoreSemantics != "BOARD_TOTAL" || *matrix.SolvedCountScope != "VISIBLE_COLUMNS" ||
		*matrix.HistoryAvailable {
		t.Fatalf("matrix semantics = %s/%s history %v", *matrix.ScoreSemantics,
			*matrix.SolvedCountScope, *matrix.HistoryAvailable)
	}
	row := matrix.Items[0]
	if *row.Place != 1 || *row.Score != 10 || *row.SolvedCount != 1 || len(row.Cells) != 1 {
		t.Fatalf("matrix row = place %d score %d solved %d cells %d", *row.Place, *row.Score,
			*row.SolvedCount, len(row.Cells))
	}
	if string(*row.Cells[0].TaskUUID) != firstTaskID || *row.Cells[0].AwardedPoints != 10 {
		t.Fatalf("matrix cell = %s/%d, want the accepted first task", *row.Cells[0].TaskUUID,
			*row.Cells[0].AwardedPoints)
	}
	if string(*matrix.Columns[1].TaskUUID) != secondTaskID || *matrix.Columns[1].Points != 20 {
		t.Fatalf("matrix column = %s/%d, want the second task with its display points",
			*matrix.Columns[1].TaskUUID, *matrix.Columns[1].Points)
	}

	// The column page is independent of the row page and echoes its own bounds.
	paged := decode[oapimodels.ScoreboardMatrixResponse](t, doJSON(t, router, http.MethodGet,
		matrixPath+"?limit=1&offset=0&columnLimit=1&columnOffset=1", playerToken, nil, nil, http.StatusOK),
		http.StatusOK)
	if *paged.ColumnsTotal != 2 || len(paged.Columns) != 1 ||
		string(*paged.Columns[0].TaskUUID) != secondTaskID {
		t.Fatalf("paged columns = total %d len %d", *paged.ColumnsTotal, len(paged.Columns))
	}
	if *paged.ColumnLimit != 1 || *paged.ColumnOffset != 1 {
		t.Fatalf("paged column echo = %d/%d", *paged.ColumnLimit, *paged.ColumnOffset)
	}
	if *paged.Items[0].SolvedCount != 0 || len(paged.Items[0].Cells) != 0 {
		t.Fatalf("paged row solved count = %d, want only the returned column", *paged.Items[0].SolvedCount)
	}

	// Out-of-range values keep the existing 422 VALIDATION_FAILED envelope.
	for _, invalid := range []struct {
		query string
		field string
	}{
		{"limit=0", "query.limit"},
		{"limit=101", "query.limit"},
		{"offset=-1", "query.offset"},
		{"columnLimit=0", "query.columnLimit"},
		{"columnLimit=151", "query.columnLimit"},
		{"columnOffset=-1", "query.columnOffset"},
	} {
		problemBody := doJSON(t, router, http.MethodGet, matrixPath+"?"+invalid.query,
			playerToken, nil, nil, http.StatusUnprocessableEntity)
		problem := decode[oapimodels.Http422ValidationFailedError](t, problemBody, http.StatusUnprocessableEntity)
		if problem.Code == nil || *problem.Code != "VALIDATION_FAILED" || len(problem.FieldErrors) == 0 {
			t.Fatalf("%s error = %+v", invalid.query, problem)
		}
		found := false
		for _, field := range problem.FieldErrors {
			if field.Field != nil && *field.Field == invalid.field {
				found = true
			}
		}
		if !found {
			t.Fatalf("%s fieldErrors = %+v, want %s", invalid.query, problem.FieldErrors, invalid.field)
		}
	}

	// Authentication and permission gates are the existing scoreboard ones.
	doJSON(t, router, http.MethodGet, matrixPath, "", nil, nil, http.StatusUnauthorized)
	doJSON(t, router, http.MethodGet, matrixPath, outsiderToken, nil, nil, http.StatusForbidden)

	// A staff management preview reads the canonical ranking but receives no
	// columns, no cells and no module/task metadata.
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO board_role_bindings (board_id, user_id, role, granted_by)
		VALUES ($1, (SELECT id FROM users WHERE username='matrix_http_staff'), 'board_editor', $2)`,
		boardID, adminUser.ID); err != nil {
		t.Fatalf("grant staff: %v", err)
	}
	staffBody := doJSON(t, router, http.MethodGet, matrixPath, staffToken, nil, nil, http.StatusOK)
	staffMatrix := decode[oapimodels.ScoreboardMatrixResponse](t, staffBody, http.StatusOK)
	validateRawAgainstSchema(t, "ScoreboardMatrixResponse", staffBody)
	if *staffMatrix.Total != 1 || len(staffMatrix.Items) != 1 || *staffMatrix.Items[0].Score != 10 {
		t.Fatalf("staff preview ranking = %+v, want the canonical row", staffMatrix.Items)
	}
	if *staffMatrix.ColumnsTotal != 0 || len(staffMatrix.Columns) != 0 {
		t.Fatalf("staff preview columns = %+v, want none", staffMatrix.Columns)
	}
	if *staffMatrix.Items[0].SolvedCount != 0 || len(staffMatrix.Items[0].Cells) != 0 {
		t.Fatalf("staff preview cells = %+v, want none", staffMatrix.Items[0].Cells)
	}
	if containsBytes(staffBody, "First") || containsBytes(staffBody, "Tasks") {
		t.Fatalf("staff preview leaked task/module metadata: %s", string(staffBody))
	}

	// Hidden rating keeps the participant 403 RATING_HIDDEN gate.
	hiddenBoard := decode[oapimodels.Board](t, doJSON(t, router, http.MethodPost, "/api/v2/admin/boards", adminToken, map[string]any{
		"slug": "matrix-http-hidden", "name": "Matrix HTTP Hidden", "participationMode": "INDIVIDUAL",
		"registrationMode": "OPEN", "visibility": "PRIVATE",
		"startsAt": start, "endsAt": end, "rating": map[string]any{"visibility": "HIDDEN"},
	}, nil, http.StatusCreated), http.StatusCreated)
	hiddenBoardID := string(*hiddenBoard.UUID)
	hiddenModule := decode[oapimodels.AdminModule](t, doJSON(t, router, http.MethodPost,
		"/api/v2/admin/boards/"+hiddenBoardID+"/modules", adminToken, map[string]any{
			"name": "Hidden tasks", "type": "TASKS", "allowedTaskTypes": []string{"FLAG"}, "enabled": true,
		}, nil, http.StatusCreated), http.StatusCreated)
	doJSON(t, router, http.MethodPost,
		"/api/v2/admin/boards/"+hiddenBoardID+"/modules/"+string(*hiddenModule.UUID)+"/tasks", adminToken,
		map[string]any{
			"title": "Hidden", "type": "FLAG", "category": "web", "description": "",
			"points": 10, "visible": true,
			"submission":      map[string]any{"mode": "TEXT", "checker": "AUTOMATIC"},
			"acceptedAnswers": []string{"flag{matrix-http-hidden}"},
			"instance":        map[string]any{"enabled": false},
		}, nil, http.StatusCreated)
	doJSON(t, router, http.MethodPost, "/api/v2/admin/boards/"+hiddenBoardID+"/actions", adminToken,
		map[string]any{"action": "PUBLISH"}, nil, http.StatusOK)
	doJSON(t, router, http.MethodPost, "/api/v2/boards/"+hiddenBoardID+"/join", playerToken,
		map[string]any{"code": issueJoinCode(t, router, hiddenBoardID, adminToken)}, nil, http.StatusOK)
	hiddenProblem := decode[oapimodels.Http403RatingHiddenC04579eea0Error](t,
		doJSON(t, router, http.MethodGet, "/api/v2/boards/"+hiddenBoardID+"/scoreboard/matrix",
			playerToken, nil, nil, http.StatusForbidden), http.StatusForbidden)
	if hiddenProblem.Code == nil || *hiddenProblem.Code != "RATING_HIDDEN" {
		t.Fatalf("hidden rating matrix error = %+v, want RATING_HIDDEN", hiddenProblem)
	}
}
