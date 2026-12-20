package http

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/project"
	"github.com/nrf24l01/actfb/internal/users"
)

type fakeAuth struct{ user *users.User }

func (f fakeAuth) AuthenticateAccessToken(context.Context, string) (*users.User, users.AuthContext, error) {
	return f.user, users.AuthContext{}, nil
}

// recordingService captures calls and returns canned results.
type recordingService struct {
	created     *project.Project
	draft       *project.Draft
	committed   *project.CommitRecord
	classified  *project.PackageClassification
	forbiddenOn map[string]bool
	applyPlan   func(expected int64) error
}

func (s *recordingService) CreateProject(_ context.Context, _ authorization.Principal, input project.CreateProjectInput) (*project.Project, error) {
	if s.forbiddenOn["create"] {
		return nil, project.ErrForbidden
	}
	s.created = &project.Project{ID: uuid.New(), Slug: input.Slug, Name: input.Name, Kind: input.Kind}
	return s.created, nil
}

func (s *recordingService) ListProjects(context.Context, authorization.Principal, int, int) ([]*project.Project, int64, error) {
	return []*project.Project{s.created}, 1, nil
}

func (s *recordingService) GetProject(_ context.Context, _ authorization.Principal, _ uuid.UUID) (*project.Project, error) {
	if s.forbiddenOn["get"] {
		return nil, project.ErrForbidden
	}
	return s.created, nil
}

func (s *recordingService) GetDraft(context.Context, authorization.Principal, uuid.UUID) (*project.Draft, error) {
	return s.draft, nil
}

func (s *recordingService) SaveDraft(_ context.Context, _ authorization.Principal, _ uuid.UUID, input project.SaveDraftInput) (*project.Draft, error) {
	if input.ExpectedRevision != s.draft.Revision {
		return nil, project.ErrStaleRevision
	}
	s.draft = &project.Draft{ProjectID: s.created.ID, Revision: input.ExpectedRevision + 1, Paths: input.Paths}
	return s.draft, nil
}

func (s *recordingService) Commit(context.Context, authorization.Principal, uuid.UUID, project.CommitRequest) (*project.CommitRecord, error) {
	s.committed = &project.CommitRecord{SHA: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0", Note: "n", TreeDigest: "digest"}
	return s.committed, nil
}

func (s *recordingService) History(context.Context, authorization.Principal, uuid.UUID, int) ([]*project.CommitRecord, error) {
	return []*project.CommitRecord{s.committed}, nil
}

func (s *recordingService) DiffCommits(context.Context, authorization.Principal, uuid.UUID, string, string) ([]project.DiffEntry, error) {
	return []project.DiffEntry{{Path: "a.txt", Status: "modified", Old: "x", New: "y"}}, nil
}

func (s *recordingService) RestoreCommit(context.Context, authorization.Principal, uuid.UUID, project.RestoreRequest) (*project.CommitRecord, error) {
	return s.committed, nil
}

func (s *recordingService) PublishRelease(_ context.Context, _ authorization.Principal, _ uuid.UUID, request project.PublishRequest) (*project.Release, error) {
	if request.CommitSHA == "" {
		return nil, project.ErrNotFound
	}
	return &project.Release{ID: uuid.New(), Version: 1, CommitSHA: request.CommitSHA}, nil
}

func (s *recordingService) PutAutosave(context.Context, authorization.Principal, uuid.UUID, project.AutosaveInput) error {
	return nil
}

func (s *recordingService) GetAutosave(context.Context, authorization.Principal, uuid.UUID) (*project.Autosave, error) {
	return nil, nil
}

func (s *recordingService) ExportCommit(context.Context, authorization.Principal, uuid.UUID, string, project.ExportFormat) ([]byte, error) {
	return []byte("export-bytes"), nil
}

func (s *recordingService) AnalyzeTree(tree map[string]project.CommitFile) (*project.PackageClassification, error) {
	if s.forbiddenOn["analyze"] {
		return nil, project.ErrForbidden
	}
	return project.ClassifyPackage(tree)
}

func (s *recordingService) ListReleases(context.Context, authorization.Principal, uuid.UUID) ([]*project.Release, error) {
	return []*project.Release{{Version: 1, CommitSHA: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0"}}, nil
}

// ApplyDraft implements the DraftApplier extension.
func (s *recordingService) ApplyDraft(_ authorization.Principal, _ uuid.UUID, expected int64, _ []project.DraftPath) error {
	if s.applyPlan != nil {
		return s.applyPlan(expected)
	}
	return nil
}

func newTestRouter(t *testing.T, service *recordingService, user *users.User) *echo.Echo {
	t.Helper()
	e := echo.New()
	handler := NewHandler(service, fakeAuth{user: user})
	handler.RegisterRoutes(e)
	return e
}

func doJSON(t *testing.T, e *echo.Echo, method, path string, body any, token string) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		reader = bytes.NewReader(raw)
	} else {
		reader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, reader)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	out := map[string]any{}
	if rec.Body.Len() > 0 && rec.Header().Get("Content-Type") == "application/json" {
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
	}
	return rec, out
}

func TestProjectRoutesRequireAuth(t *testing.T) {
	service := &recordingService{}
	e := newTestRouter(t, service, &users.User{ID: uuid.New()})

	rec, _ := doJSON(t, e, http.MethodGet, "/api/v2/admin/projects", nil, "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated list status = %d", rec.Code)
	}
}

func TestProjectRoutesLifecycle(t *testing.T) {
	user := &users.User{ID: uuid.New()}
	service := &recordingService{draft: &project.Draft{Revision: 0}}
	e := newTestRouter(t, service, user)

	// Create.
	rec, body := doJSON(t, e, http.MethodPost, "/api/v2/admin/projects", map[string]any{
		"slug": "welcome", "name": "Welcome", "kind": "TASK",
	}, "tok")
	if rec.Code != http.StatusCreated {
		t.Fatalf("create status = %d body=%v", rec.Code, body)
	}
	projectID, _ := body["id"].(string)
	if projectID == "" {
		t.Fatalf("missing id in %v", body)
	}

	// Draft save with CAS.
	rec, body = doJSON(t, e, http.MethodPut, "/api/v2/admin/projects/"+projectID+"/draft", map[string]any{
		"expectedRevision": 0,
		"paths": []map[string]any{
			{"path": "task.yaml", "content": base64.StdEncoding.EncodeToString([]byte("apiVersion: actfb.dev/v1\n"))},
		},
	}, "tok")
	if rec.Code != http.StatusOK {
		t.Fatalf("draft save status = %d body=%v", rec.Code, body)
	}
	if revision, _ := body["revision"].(float64); revision != 1 {
		t.Fatalf("revision = %v", body["revision"])
	}

	// Stale revision conflicts (409).
	rec, _ = doJSON(t, e, http.MethodPut, "/api/v2/admin/projects/"+projectID+"/draft", map[string]any{
		"expectedRevision": 0,
		"paths":            []map[string]any{{"path": "x", "content": ""}},
	}, "tok")
	if rec.Code != http.StatusConflict {
		t.Fatalf("stale save status = %d", rec.Code)
	}

	// Commit.
	rec, body = doJSON(t, e, http.MethodPost, "/api/v2/admin/projects/"+projectID+"/commits", map[string]any{"note": "initial"}, "tok")
	if rec.Code != http.StatusCreated {
		t.Fatalf("commit status = %d", rec.Code)
	}
	if sha, _ := body["sha"].(string); len(sha) != 40 {
		t.Fatalf("commit sha = %v", body["sha"])
	}

	// Import analyze with a minimal package.
	tarBody := buildSingleFileTar(t, "task.yaml", "apiVersion: actfb.dev/v1\nkind: Task\nmetadata: {slug: a, name: A}\n")
	req := httptest.NewRequest(http.MethodPost, "/api/v2/admin/imports", bytes.NewReader(tarBody))
	req.Header.Set("Content-Type", "application/x-tar")
	req.Header.Set("X-Filename", "task.tar")
	req.Header.Set("Authorization", "Bearer tok")
	recorder := httptest.NewRecorder()
	e.ServeHTTP(recorder, req)
	if recorder.Code != http.StatusOK {
		t.Fatalf("import analyze status = %d body=%s", recorder.Code, recorder.Body.String())
	}
	plan := map[string]any{}
	if err := json.Unmarshal(recorder.Body.Bytes(), &plan); err != nil {
		t.Fatalf("plan decode: %v", err)
	}
	root, _ := plan["root"].(map[string]any)
	if root == nil || root["kind"] != "Task" {
		t.Fatalf("plan root = %v", plan["root"])
	}
	importID, _ := plan["importId"].(string)
	planHash, _ := plan["planHash"].(string)
	if importID == "" || planHash == "" {
		t.Fatalf("missing staging reference: %v", plan)
	}

	// Apply with the exact plan hash: the fake service records the draft.
	service.applyPlan = func(expected int64) error { return nil }
	rec, body = doJSON(t, e, http.MethodPost, "/api/v2/admin/imports/"+importID+"/apply", map[string]any{
		"projectId":        projectID,
		"expectedPlanHash": planHash,
		"expectedRevision": 0,
	}, "tok")
	if rec.Code != http.StatusOK {
		t.Fatalf("apply status = %d body=%v", rec.Code, body)
	}

	// Apply with a wrong hash is rejected.
	rec, _ = doJSON(t, e, http.MethodPost, "/api/v2/admin/imports/"+importID+"/apply", map[string]any{
		"projectId":        projectID,
		"expectedPlanHash": "deadbeef",
		"expectedRevision": 0,
	}, "tok")
	if rec.Code != http.StatusConflict && rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("wrong-hash apply status = %d", rec.Code)
	}
}

func buildSingleFileTar(t *testing.T, name, content string) []byte {
	t.Helper()
	tree := map[string]project.CommitFile{
		name: {Path: name, Mode: "100644", Content: []byte(content)},
	}
	data, err := project.BuildTarArchive(tree)
	if err != nil {
		t.Fatalf("build tar: %v", err)
	}
	return data
}
