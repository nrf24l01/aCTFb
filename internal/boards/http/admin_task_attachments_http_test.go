package http

import (
	"context"
	"encoding/json"
	"database/sql"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/access"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/boards"
	"github.com/nrf24l01/actfb/internal/config"
		"github.com/nrf24l01/actfb/internal/httpapi"
		"github.com/nrf24l01/actfb/internal/files"
	"github.com/nrf24l01/actfb/internal/platform/ratelimit"
	platforms3 "github.com/nrf24l01/actfb/internal/platform/s3"
	"github.com/nrf24l01/actfb/internal/users"
)

// TestAdminTaskAttachmentsInResponse verifies the read-back contract: an
// ATTACHED task attachment linked in task_attachments appears in the
// attachments field of the admin task GET response, driven through the real
// FileService adapter (list endpoint contract from swagger AdminTask).
func TestAdminTaskAttachmentsInResponse(t *testing.T) {
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		dsn = os.Getenv("ACTFB_TEST_DATABASE_URL")
	}
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run the admin attachments HTTP test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db, cleanup := openHTTPTestDB(t, ctx, dsn)
	defer cleanup()

	cfg := &config.Config{
		JWT: config.JWTConfig{
			Access:  config.JWTTokenConfig{Secret: "attach-http-access", Expiry: 900},
			Refresh: config.JWTTokenConfig{Secret: "attach-http-refresh", Expiry: 3600},
		},
		Argon2id: config.Argon2idConfig{Time: 1, Memory: 8 * 1024, Threads: 1, KeyLen: 32},
	}
	userService := users.NewUserService(db, cfg, nil, nil)
	authz := authorization.NewAuthorizer(db)
	accessSvc := access.NewService(db, authz)
	fileService, err := files.NewService(db, offlineS3Client(t, ctx), authz)
	if err != nil {
		t.Fatal(err)
	}
	service := boards.NewService(boards.NewPostgresStore(db), authz, boards.SystemClock{},
		ratelimit.NewMemoryLimiter(1024),
		boards.WithArgon2Config(cfg.Argon2id),
		boards.WithIdempotencySecret("attach-http-idempotency"),
		boards.WithAccessPolicy(accessSvc),
		boards.WithFileService(fileService))

	router := httpapi.NewRouter(slog.New(slog.NewTextHandler(io.Discard, nil)), func(context.Context) error { return nil })
	NewHandler(service, userService).RegisterRoutes(router)
	server := httptest.NewServer(router)
	t.Cleanup(server.Close)

	adminUser, adminToken := registerHTTPUser(t, ctx, userService, db, "attach_admin", true)

	// Board + single-type TASKS module + FLAG task through the real services.
	boardBody := fmt.Sprintf(`{"slug":"attach-http-%s","name":"Attachments HTTP","description":"d","participationMode":"INDIVIDUAL","registrationMode":"OPEN","visibility":"PRIVATE","rating":{"visibility":"PUBLIC"}}`,
		strings.ReplaceAll(uuid.NewString()[:8], "-", ""))
	board := adminJSON(t, server, adminToken, http.MethodPost, "/api/v2/admin/boards", boardBody, 201)
	boardUUID := board["uuid"].(string)
	module := adminJSON(t, server, adminToken, http.MethodPost, fmt.Sprintf("/api/v2/admin/boards/%s/modules", boardUUID),
		`{"name":"Attach module","type":"TASKS","enabled":true,"allowedTaskTypes":["FLAG"]}`, 201)
	moduleUUID := module["uuid"].(string)
	task := adminJSON(t, server, adminToken, http.MethodPost, fmt.Sprintf("/api/v2/admin/boards/%s/modules/%s/tasks", boardUUID, moduleUUID),
		`{"title":"Attach task","type":"FLAG","category":"general","description":"d","points":10,"visible":true,"submission":{"mode":"TEXT","checker":"AUTOMATIC","text":{"required":true,"minLength":1,"maxLength":100}},"acceptedAnswers":["actfb{attach}"],"instance":{"enabled":false}}`, 201)
	taskUUID := task["uuid"].(string)

	// Make the admin a participant so task-scope reads authorize.
	if _, err := db.Pool.Exec(ctx, `INSERT INTO board_participants (board_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, boardUUID, adminUser.ID); err != nil {
		t.Fatal(err)
	}

	// One ATTACHED attachment linked to the task (scan-path covered elsewhere).
	attached := uuid.New()
	sha := strings.Repeat("ab", 32)
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO file_objects (id, board_id, module_id, task_id, uploader_user_id, purpose, filename, content_type, size_bytes, sha256, quarantine_bucket, quarantine_key, clean_bucket, clean_key, status)
		VALUES ($1,$2,$3,$4,$5,'TASK_ATTACHMENT','brief.txt','text/plain',42,$6,'test','q/attach-http',$7,'c/attach-http','ATTACHED')
	`, attached, boardUUID, moduleUUID, taskUUID, adminUser.ID, sha,
		sql.NullString{String: "test", Valid: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool.Exec(ctx, `INSERT INTO task_attachments (task_id, file_id) VALUES ($1, $2)`, taskUUID, attached); err != nil {
		t.Fatal(err)
	}

	response := adminJSON(t, server, adminToken, http.MethodGet,
		fmt.Sprintf("/api/v2/admin/boards/%s/modules/%s/tasks/%s", boardUUID, moduleUUID, taskUUID), "", 200)
	attachments, ok := response["attachments"].([]interface{})
	if !ok {
		t.Fatalf("attachments missing or not a list: %T", response["attachments"])
	}
	if len(attachments) != 1 {
		t.Fatalf("attachments = %#v, want the single ATTACHED file", attachments)
	}
	first := attachments[0].(map[string]interface{})
	if first["filename"] != "brief.txt" {
		t.Fatalf("attachment filename = %v", first["filename"])
	}
	if first["uuid"] == "" || first["uuid"] == nil {
		t.Fatalf("attachment uuid missing: %#v", first)
	}
}

// offlineS3Client builds a real S3 client without a live object store; the
// attachments listing under test never touches object storage (metadata comes
// from PostgreSQL), so connectivity is never exercised on this path.
func offlineS3Client(t *testing.T, ctx context.Context) *platforms3.Client {
	t.Helper()
	client, err := platforms3.New(ctx, config.S3Config{
		Endpoint: "http://127.0.0.1:19000", PresignEndpoint: "http://127.0.0.1:19000",
		AccessKeyID: "offline", SecretAccessKey: "offline",
		Bucket: "attach-http-offline", Region: "us-east-1", AddressingStyle: "path",
	})
	if err != nil {
		t.Fatal(err)
	}
	return client
}

func adminJSON(t *testing.T, server *httptest.Server, token, method, path, body string, want int) map[string]interface{} {	t.Helper()
	var reader *strings.Reader
	if body == "" {
		reader = strings.NewReader("")
	} else {
		reader = strings.NewReader(body)
	}
	request := httptest.NewRequest(method, path, reader)
	request.Header.Set("Authorization", "Bearer "+token)
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Idempotency-Key", "attach-http-"+path+method)
	}
	recorder := httptest.NewRecorder()
	server.Config.Handler.ServeHTTP(recorder, request)
	if recorder.Code != want {
		body := recorder.Body.String()
		if len(body) > 300 {
			body = body[:300]
		}
		t.Fatalf("%s %s = %d %s, want %d", method, path, recorder.Code, body, want)
	}
	var value map[string]interface{}
	if err := json.Unmarshal(recorder.Body.Bytes(), &value); err != nil {
		t.Fatalf("decode response: %v: %s", err, recorder.Body.String()[:min(len(recorder.Body.String()), 300)])
	}
	return value
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
