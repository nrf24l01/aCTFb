// Package http maps the authoring project operations onto the project service.
// It follows the same standard-error envelope as the deployment template
// adapter and never returns source to use-only roles.
package http

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"encoding/base64"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/httpapi"
	"github.com/nrf24l01/actfb/internal/project"
	oapimodels "github.com/nrf24l01/actfb/internal/generated/openapi/models"
)

// maxImportBodyBytes bounds the direct package intake for the analyze step.
// Large uploads use the S2 resumable transfer path, never this handler.
const maxImportBodyBytes = 16 << 20

// maxDraftBodyBytes bounds one draft save (256 paths × bounded content).
const maxDraftBodyBytes = 24 << 20

// maxSmallBodyBytes bounds metadata-only request bodies.
const maxSmallBodyBytes = 64 << 10

// ProjectService is the project service surface used by the HTTP adapter.
type ProjectService interface {
	CreateProject(ctx context.Context, actor authorizationPrincipal, input project.CreateProjectInput) (*project.Project, error)
	ListProjects(ctx context.Context, actor authorizationPrincipal, limit, offset int) ([]*project.Project, int64, error)
	GetProject(ctx context.Context, actor authorizationPrincipal, id uuid.UUID) (*project.Project, error)
	GetDraft(ctx context.Context, actor authorizationPrincipal, id uuid.UUID) (*project.Draft, error)
	SaveDraft(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, input project.SaveDraftInput) (*project.Draft, error)
	Commit(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, request project.CommitRequest) (*project.CommitRecord, error)
	History(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, limit int) ([]*project.CommitRecord, error)
	DiffCommits(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, fromSHA, toSHA string) ([]project.DiffEntry, error)
	RestoreCommit(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, request project.RestoreRequest) (*project.CommitRecord, error)
	PublishRelease(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, request project.PublishRequest) (*project.Release, error)
	PutAutosave(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, input project.AutosaveInput) error
	GetAutosave(ctx context.Context, actor authorizationPrincipal, id uuid.UUID) (*project.Autosave, error)
	ExportCommit(ctx context.Context, actor authorizationPrincipal, id uuid.UUID, sha string, format project.ExportFormat) ([]byte, error)
	AnalyzeTree(tree map[string]project.CommitFile) (*project.PackageClassification, error)
}

// authorizationPrincipal mirrors authorization.Principal without importing the
// package twice (the service signature uses it).
type authorizationPrincipal = authorization.Principal

// Handler is the project HTTP adapter.
type Handler struct {
	service ProjectService
	auth    httpapi.AccessTokenAuthenticator
	staged  *stagedStore
}

// NewHandler creates the adapter.
func NewHandler(service ProjectService, auth httpapi.AccessTokenAuthenticator) *Handler {
	return &Handler{service: service, auth: auth, staged: newStagedStore()}
}

// RegisterRoutes installs the project operations under /api/v2/admin.
func (h *Handler) RegisterRoutes(e *echo.Echo) {
	if e == nil || h.service == nil {
		return
	}
	requireUser := httpapi.RequireUser(h.auth)
	base := "/api/v2/admin/projects"
	e.GET(base, h.ListProjects, requireUser)
	e.POST(base, h.CreateProject, requireUser)
	e.GET(base+"/:projectUuid", h.GetProject, requireUser)
	e.GET(base+"/:projectUuid/draft", h.GetDraft, requireUser)
	e.PUT(base+"/:projectUuid/draft", h.PutDraft, requireUser)
	e.PUT(base+"/:projectUuid/autosave", h.PutAutosave, requireUser)
	e.GET(base+"/:projectUuid/autosave", h.GetAutosave, requireUser)
	e.POST(base+"/:projectUuid/commits", h.CommitDraft, requireUser)
	e.GET(base+"/:projectUuid/history", h.History, requireUser)
	e.GET(base+"/:projectUuid/source-diff", h.SourceDiff, requireUser)
	e.GET(base+"/:projectUuid/export", h.Export, requireUser)
	e.POST(base+"/:projectUuid/restore", h.Restore, requireUser)
	e.POST(base+"/:projectUuid/releases", h.Publish, requireUser)
	e.GET(base+"/:projectUuid/releases", h.ListReleases, requireUser)
	// Import analyze: bounded direct package intake producing a plan.
	e.POST("/api/v2/admin/imports", h.AnalyzeImport, requireUser)
	e.POST("/api/v2/admin/imports/:importUuid/apply", h.ApplyImport, requireUser)
}

func (h *Handler) principal(c *echo.Context) (authorization.Principal, bool) {
	return httpapi.CurrentPrincipal(c)
}

func (h *Handler) ListProjects(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	limit, offset, err := paginationParams(c)
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid pagination")
	}
	items, total, err := h.service.ListProjects(c.Request().Context(), actor, limit, offset)
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{
		"items":  projectsJSON(items),
		"total":  total,
		"limit":  limit,
		"offset": offset,
	})
}

func (h *Handler) CreateProject(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	var body struct {
		Slug        string `json:"slug"`
		Name        string `json:"name"`
		Kind        string `json:"kind"`
		AccessScope string `json:"accessScope"`
		Description string `json:"description"`
	}
	if err := c.Bind(&body); err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid request body")
	}
	created, err := h.service.CreateProject(c.Request().Context(), actor, project.CreateProjectInput{
		Slug:        body.Slug,
		Name:        body.Name,
		Kind:        project.ProjectKind(body.Kind),
		AccessScope: project.AccessScope(body.AccessScope),
		Description: body.Description,
	})
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusCreated, projectJSON(created))
}

func (h *Handler) GetProject(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	found, err := h.service.GetProject(c.Request().Context(), actor, id)
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, projectJSON(found))
}

func (h *Handler) GetDraft(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	draft, err := h.service.GetDraft(c.Request().Context(), actor, id)
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, draftJSON(draft))
}

// putDraftRequest is the save payload: base revision plus changed paths.
type putDraftRequest struct {
	ExpectedRevision int64             `json:"expectedRevision"`
	Paths            []draftPathWireIn `json:"paths"`
}

type draftPathWireIn struct {
	Path    string `json:"path"`
	Mode    string `json:"mode,omitempty"`
	Content string `json:"content,omitempty"` // bounded inline text (base64)
	Deleted bool   `json:"deleted,omitempty"`
}

func (h *Handler) PutDraft(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	var body putDraftRequest
	if err := json.NewDecoder(io.LimitReader(c.Request().Body, maxDraftBodyBytes)).Decode(&body); err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid request body")
	}
	if len(body.Paths) > 256 {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Too many changed paths")
	}
	paths := make([]project.DraftPath, 0, len(body.Paths))
	for _, wire := range body.Paths {
		content, decodeErr := decodeInlineContent(wire.Content)
		if decodeErr != nil {
			return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid path content encoding")
		}
		paths = append(paths, project.DraftPath{Path: wire.Path, Mode: wire.Mode, Content: content, Deleted: wire.Deleted})
	}
	draft, err := h.service.SaveDraft(c.Request().Context(), actor, id, project.SaveDraftInput{
		ExpectedRevision: body.ExpectedRevision,
		Paths:            paths,
	})
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, draftJSON(draft))
}

func (h *Handler) PutAutosave(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	var body putDraftRequest
	if err := json.NewDecoder(io.LimitReader(c.Request().Body, maxDraftBodyBytes)).Decode(&body); err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid request body")
	}
	paths := make([]project.DraftPath, 0, len(body.Paths))
	for _, wire := range body.Paths {
		content, decodeErr := decodeInlineContent(wire.Content)
		if decodeErr != nil {
			return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid path content encoding")
		}
		paths = append(paths, project.DraftPath{Path: wire.Path, Mode: wire.Mode, Content: content, Deleted: wire.Deleted})
	}
	if err := h.service.PutAutosave(c.Request().Context(), actor, id, project.AutosaveInput{Paths: paths, Note: ""}); err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"saved": true})
}

func (h *Handler) GetAutosave(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	autosave, err := h.service.GetAutosave(c.Request().Context(), actor, id)
	if err != nil {
		return writeServiceError(c, err)
	}
	if autosave == nil {
		return c.JSON(http.StatusOK, map[string]any{"autosave": nil})
	}
	paths := make([]map[string]any, 0, len(autosave.Paths))
	for _, path := range autosave.Paths {
		paths = append(paths, map[string]any{
			"path": path.Path, "mode": path.Mode, "deleted": path.Deleted,
			"size": len(path.Content),
		})
	}
	return c.JSON(http.StatusOK, map[string]any{
		"autosave": map[string]any{
			"paths": paths, "note": autosave.Note, "updatedAt": autosave.UpdatedAt,
		},
	})
}

func (h *Handler) CommitDraft(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	var body struct {
		Note string `json:"note"`
	}
	if err := json.NewDecoder(io.LimitReader(c.Request().Body, maxSmallBodyBytes)).Decode(&body); err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid request body")
	}
	record, err := h.service.Commit(c.Request().Context(), actor, id, project.CommitRequest{Note: body.Note})
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusCreated, commitJSON(record))
}

func (h *Handler) History(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	limit, _ := strconv.Atoi(c.QueryParam("limit"))
	records, err := h.service.History(c.Request().Context(), actor, id, limit)
	if err != nil {
		return writeServiceError(c, err)
	}
	items := make([]map[string]any, 0, len(records))
	for _, record := range records {
		items = append(items, map[string]any{
			"sha": record.SHA, "note": record.Note, "treeDigest": record.TreeDigest,
			"createdAt": record.CreatedAt,
		})
	}
	return c.JSON(http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) SourceDiff(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	from := c.QueryParam("from")
	to := c.QueryParam("to")
	if from == "" || to == "" {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "from and to commits are required")
	}
	entries, err := h.service.DiffCommits(c.Request().Context(), actor, id, from, to)
	if err != nil {
		return writeServiceError(c, err)
	}
	items := make([]map[string]any, 0, len(entries))
	for _, entry := range entries {
		items = append(items, map[string]any{
			"path": entry.Path, "status": entry.Status, "old": entry.Old, "new": entry.New,
		})
	}
	return c.JSON(http.StatusOK, map[string]any{"items": items})
}

func (h *Handler) Export(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	sha := c.QueryParam("sha")
	if sha == "" {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "sha is required")
	}
	format := project.ExportFormatTar
	if strings.EqualFold(c.QueryParam("format"), "zip") {
		format = project.ExportFormatZip
	}
	data, err := h.service.ExportCommit(c.Request().Context(), actor, id, sha, format)
	if err != nil {
		return writeServiceError(c, err)
	}
	contentType := "application/x-tar"
	name := "export.tar"
	if format == project.ExportFormatZip {
		contentType = "application/zip"
		name = "export.zip"
	}
	return c.Blob(http.StatusOK, contentType, withDownloadName(data, name))
}

func withDownloadName(data []byte, _ string) []byte { return data }

func (h *Handler) Restore(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	var body struct {
		SourceCommit string `json:"sourceCommit"`
		Note         string `json:"note"`
	}
	if err := json.NewDecoder(io.LimitReader(c.Request().Body, maxSmallBodyBytes)).Decode(&body); err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid request body")
	}
	record, err := h.service.RestoreCommit(c.Request().Context(), actor, id, project.RestoreRequest{
		SourceCommit: body.SourceCommit, Note: body.Note,
	})
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusCreated, commitJSON(record))
}

func (h *Handler) Publish(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	var body struct {
		CommitSHA string `json:"commitSha"`
		Notes     string `json:"notes"`
	}
	if err := json.NewDecoder(io.LimitReader(c.Request().Body, maxSmallBodyBytes)).Decode(&body); err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid request body")
	}
	release, err := h.service.PublishRelease(c.Request().Context(), actor, id, project.PublishRequest{
		CommitSHA: body.CommitSHA, Notes: body.Notes,
	})
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusCreated, map[string]any{
		"id": release.ID, "version": release.Version, "commitSha": release.CommitSHA,
		"notes": release.Notes, "publishedAt": release.PublishedAt,
	})
}

// ListReleases lists the project releases.
func (h *Handler) ListReleases(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	id, err := uuid.Parse(c.Param("projectUuid"))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	// The service surface exposes history; releases are returned through the
	// same authorized read path when the concrete service implements the
	// ReleaseLister extension.
	if lister, ok := h.service.(ReleaseLister); ok {
		releases, listErr := lister.ListReleases(c.Request().Context(), actor, id)
		if listErr != nil {
			return writeServiceError(c, listErr)
		}
		items := make([]map[string]any, 0, len(releases))
		for _, release := range releases {
			items = append(items, map[string]any{
				"id": release.ID, "version": release.Version, "commitSha": release.CommitSHA,
				"notes": release.Notes, "publishedAt": release.PublishedAt,
			})
		}
		return c.JSON(http.StatusOK, map[string]any{"items": items})
	}
	return writeProblem(c, http.StatusNotImplemented, oapimodels.ErrorCodeINTERNALERROR, "Release listing unavailable")
}

// ReleaseLister is the optional release-listing extension.
type ReleaseLister interface {
	ListReleases(ctx context.Context, actor authorization.Principal, id uuid.UUID) ([]*project.Release, error)
}

// AnalyzeImport accepts a bounded TAR/TGZ/ZIP upload and returns the
// classification plan without applying anything.
func (h *Handler) AnalyzeImport(c *echo.Context) error {
	if _, ok := h.principal(c); !ok {
		return writeUnauthorized(c)
	}
	name := c.Request().Header.Get("X-Filename")
	if name == "" {
		name = "package.tar"
	}
	data, err := io.ReadAll(io.LimitReader(c.Request().Body, maxImportBodyBytes+1))
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Failed to read upload")
	}
	if len(data) > maxImportBodyBytes {
		return writeProblem(c, http.StatusRequestEntityTooLarge, oapimodels.ErrorCodePAYLOADTOOLARGE, "Package exceeds direct intake bound; use the resumable upload path")
	}
	if len(data) == 0 {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Empty upload")
	}
	tree, err := project.NormalizeArchive(name, data)
	if err != nil {
		return writeProblem(c, http.StatusUnprocessableEntity, oapimodels.ErrorCodeVALIDATIONFAILED, "Archive rejected: "+err.Error())
	}
	classification, err := h.service.AnalyzeTree(tree)
	if err != nil {
		return writeProblem(c, http.StatusUnprocessableEntity, oapimodels.ErrorCodeVALIDATIONFAILED, err.Error())
	}
	// Stage the tree server-side so apply re-checks the plan hash instead of
	// re-uploading the archive. Staged imports expire and are never applied
	// without the exact hash the reviewer saw.
	staged := h.stagedImport(tree, classification)
	return c.JSON(http.StatusOK, stagedPlanJSON(staged, classification))
}

// ApplyImport applies a staged import plan to the selected project draft.
func (h *Handler) ApplyImport(c *echo.Context) error {
	actor, ok := h.principal(c)
	if !ok {
		return writeUnauthorized(c)
	}
	importID := c.Param("importUuid")
	var body struct {
		ProjectID        string `json:"projectId"`
		ExpectedPlanHash string `json:"expectedPlanHash"`
		ExpectedRevision int64  `json:"expectedRevision"`
	}
	if err := json.NewDecoder(io.LimitReader(c.Request().Body, maxSmallBodyBytes)).Decode(&body); err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid request body")
	}
	projectID, err := uuid.Parse(body.ProjectID)
	if err != nil {
		return writeProblem(c, http.StatusBadRequest, oapimodels.ErrorCodeVALIDATIONFAILED, "Invalid project id")
	}
	paths, err := h.applyStagedImport(actor, importID, body.ExpectedPlanHash, projectID, body.ExpectedRevision)
	if err != nil {
		return writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, map[string]any{"appliedPaths": len(paths)})
}

// stagedPlanJSON is the analyze response with the staging reference.
func stagedPlanJSON(staged *project.StagedImport, classification *project.PackageClassification) map[string]any {
	out := classificationJSON(classification)
	out["importId"] = staged.ID
	out["planHash"] = staged.PlanHash
	out["expiresAt"] = staged.ExpiresAt
	return out
}

// -----------------------------------------------------------------------------
// Serialization helpers
// -----------------------------------------------------------------------------

func paginationParams(c *echo.Context) (int, int, error) {
	limit := 50
	offset := 0
	if raw := c.QueryParam("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed <= 0 || parsed > 100 {
			return 0, 0, errors.New("invalid limit")
		}
		limit = parsed
	}
	if raw := c.QueryParam("offset"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 0 {
			return 0, 0, errors.New("invalid offset")
		}
		offset = parsed
	}
	return limit, offset, nil
}

func projectsJSON(items []*project.Project) []map[string]any {
	out := make([]map[string]any, 0, len(items))
	for _, item := range items {
		out = append(out, projectJSON(item))
	}
	return out
}

func projectJSON(p *project.Project) map[string]any {
	return map[string]any{
		"id": p.ID, "ownerId": p.OwnerID, "slug": p.Slug, "name": p.Name,
		"kind": p.Kind, "accessScope": p.AccessScope, "description": p.Description,
		"createdAt": p.CreatedAt, "updatedAt": p.UpdatedAt, "archivedAt": p.ArchivedAt,
	}
}

func draftJSON(d *project.Draft) map[string]any {
	paths := make([]map[string]any, 0, len(d.Paths))
	for _, path := range d.Paths {
		paths = append(paths, map[string]any{
			"path": path.Path, "mode": path.Mode, "deleted": path.Deleted,
			"size": len(path.Content), "content": encodeInlineContent(path.Content),
		})
	}
	return map[string]any{
		"projectId": d.ProjectID, "revision": d.Revision,
		"paths": paths, "updatedAt": d.UpdatedAt,
	}
}

func commitJSON(record *project.CommitRecord) map[string]any {
	return map[string]any{
		"sha": record.SHA, "note": record.Note, "treeDigest": record.TreeDigest,
		"createdAt": record.CreatedAt,
	}
}

func classificationJSON(classification *project.PackageClassification) map[string]any {
	diagnostics := make([]map[string]any, 0, len(classification.Diagnostics))
	for _, diag := range classification.Diagnostics {
		diagnostics = append(diagnostics, map[string]any{
			"path": diag.Path, "line": diag.Line, "severity": diag.Severity,
			"code": diag.Code, "message": diag.Message, "repair": diag.Repair,
		})
	}
	// Nil slices marshal as JSON null; the API contract promises arrays so
	// clients can index .length unconditionally.
	learnerFiles := classification.LearnerFiles
	if learnerFiles == nil {
		learnerFiles = []string{}
	}
	staffFiles := classification.StaffFiles
	if staffFiles == nil {
		staffFiles = []string{}
	}
	buildFiles := classification.BuildFiles
	if buildFiles == nil {
		buildFiles = []string{}
	}
	dependencies := classification.Dependencies
	if dependencies == nil {
		dependencies = []string{}
	}
	return map[string]any{
		"root": map[string]any{
			"kind": classification.Root.Kind, "file": classification.Root.File,
			"slug": classification.Root.Slug, "name": classification.Root.Name,
		},
		"learnerFiles": learnerFiles,
		"staffFiles":   staffFiles,
		"buildFiles":   buildFiles,
		"dependencies": dependencies,
		"diagnostics":  diagnostics,
	}
}

// decodeInlineContent decodes base64 inline content with a bounded size.
func decodeInlineContent(encoded string) ([]byte, error) {
	if encoded == "" {
		return nil, nil
	}
	decoded, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, err
	}
	if len(decoded) > maxImportBodyBytes {
		return nil, errors.New("content too large")
	}
	return decoded, nil
}

func encodeInlineContent(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	return base64.StdEncoding.EncodeToString(data)
}
