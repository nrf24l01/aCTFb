package http

import (
	"context"
	"encoding/json"
	"io"
	"net/http"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/httpapi"
	"github.com/nrf24l01/actfb/internal/project"
)


// RegisterMaterializationRoutes mounts the release materialization and board
// binding operations: POST .../materialize (compile + native versions),
// POST .../bind (attach a board module to an exact release). Both are
// publish-grade: the service enforces the dual gate (project publish +
// module.tasks.manage) internally.
func RegisterMaterializationRoutes(e *echo.Echo, service ProjectService, auth httpapi.AccessTokenAuthenticator) {
	if e == nil || service == nil {
		return
	}
	requireUser := httpapi.RequireUser(auth)
	base := "/api/v2/admin/projects/:projectUuid"
	e.POST(base+"/materialize", hMaterialize(service), requireUser)
	e.POST(base+"/bind", hBindRelease(service), requireUser)
}

// MaterializationPublisher is the optional extension the concrete service
// implements; routes degrade honestly when absent. The principal shape is the
// httpapi package's (authorization.Principal).
type MaterializationPublisher interface {
	MaterializeRelease(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, input project.PublishReleaseInput) (*project.MaterializedRelease, error)
	BindRelease(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, commitSHA string, boardID, moduleID uuid.UUID, overrides map[string]any) error
}


func hMaterialize(service ProjectService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		projectID, err := uuid.Parse(c.Param("projectUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid project id")
		}
		var body struct {
			CommitSHA   string   `json:"commitSha"`
			Notes       string   `json:"notes,omitempty"`
			TargetKinds []string `json:"targetKinds,omitempty"`
		}
		raw, err := io.ReadAll(io.LimitReader(c.Request().Body, 64<<10))
		if err != nil || len(raw) == 0 {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		}
		if err := json.Unmarshal(raw, &body); err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		}
		if body.CommitSHA == "" {
			return writeProblem(c, http.StatusUnprocessableEntity, "VALIDATION_FAILED", "commitSha is required")
		}
		kinds := make([]deployment.Kind, 0, len(body.TargetKinds))
		for _, raw := range body.TargetKinds {
			kinds = append(kinds, deployment.Kind(raw))
		}
		publisher, ok := service.(MaterializationPublisher)
		if !ok {
			return writeProblem(c, http.StatusNotImplemented, "INTERNAL_ERROR", "Materialization unavailable")
		}
		result, err := publisher.MaterializeRelease(c.Request().Context(), actor, projectID, project.PublishReleaseInput{
			CommitSHA:   body.CommitSHA,
			Notes:       body.Notes,
			TargetKinds: kinds,
		})
		if err != nil {
			return writeServiceError(c, err)
		}
		return c.JSON(http.StatusCreated, map[string]any{
			"release":         result.Release,
			"materializations": result.Materializations,
		})
	}
}

func hBindRelease(service ProjectService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		projectID, err := uuid.Parse(c.Param("projectUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid project id")
		}
		var body struct {
			CommitSHA string         `json:"commitSha"`
			BoardID   string         `json:"boardId"`
			ModuleID  string         `json:"moduleId"`
			Overrides map[string]any `json:"overrides,omitempty"`
		}
		raw, err := io.ReadAll(io.LimitReader(c.Request().Body, 64<<10))
		if err != nil || len(raw) == 0 {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		}
		if err := json.Unmarshal(raw, &body); err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		}
		boardID, boardErr := uuid.Parse(body.BoardID)
		if boardErr != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid boardId")
		}
		moduleID, moduleErr := uuid.Parse(body.ModuleID)
		if moduleErr != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid moduleId")
		}
		if body.CommitSHA == "" {
			return writeProblem(c, http.StatusUnprocessableEntity, "VALIDATION_FAILED", "commitSha is required")
		}
		publisher, ok := service.(MaterializationPublisher)
		if !ok {
			return writeProblem(c, http.StatusNotImplemented, "INTERNAL_ERROR", "Binding unavailable")
		}
		if err := publisher.BindRelease(c.Request().Context(), actor, projectID, body.CommitSHA, boardID, moduleID, body.Overrides); err != nil {
			return writeServiceError(c, err)
		}
		return c.JSON(http.StatusOK, map[string]any{"bound": true})
	}
}

