package http

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/attackdefense"
	"github.com/nrf24l01/actfb/internal/httpapi"
)

// RegisterRegradeRoutes mounts the staff-only regrade surface:
// POST .../regrades (dry-run when dryRun=true), GET .../regrades/{id},
// POST .../regrades/{id}/apply, POST .../regrades/{id}/reverse.
func RegisterRegradeRoutes(e *echo.Echo, service *attackdefense.Service, auth httpapi.AccessTokenAuthenticator) {
	if e == nil || service == nil {
		return
	}
	requireUser := httpapi.RequireUser(auth)
	base := "/api/v2/admin/boards/:boardUuid/modules/:moduleUuid/attack-defense/regrades"
	e.POST(base, hRegradePreview(service), requireUser)
	e.GET(base+"/:regradeUuid", hRegradeGet(service), requireUser)
	e.POST(base+"/:regradeUuid/apply", hRegradeApply(service), requireUser)
	e.POST(base+"/:regradeUuid/reverse", hRegradeReverse(service), requireUser)
}

// regradeScopeBody is the request payload.
type regradeScopeBody struct {
	CorrectedPoints map[string]int `json:"correctedPoints"`
	Kind            string         `json:"kind,omitempty"`
	DryRun          bool           `json:"dryRun,omitempty"`
	Reason          string         `json:"reason,omitempty"`
}

func hRegradePreview(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		_, moduleID, err := boardModuleUUIDs(c)
		if err != nil {
			return err
		}
		scope, ok2, err := decodeRegradeScope(c)
		if !ok2 {
			return err
		}
		if scope.DryRun {
			preview, err := service.PreviewRegrade(c.Request().Context(), actor, moduleID, scope.RegradeScope, nil)
			if err != nil {
				return writeADServiceError(c, err)
			}
			return c.JSON(http.StatusOK, preview)
		}
		batch, err := service.ApplyRegrade(c.Request().Context(), actor, moduleID, scope.RegradeScope, scope.Reason, nil)
		if err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusCreated, batch)
	}
}

func hRegradeGet(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		id, err := uuid.Parse(c.Param("regradeUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid regrade id")
		}
		batch, err := service.GetRegrade(c.Request().Context(), actor, id)
		if err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusOK, batch)
	}
}

func hRegradeApply(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		_, moduleID, err := boardModuleUUIDs(c)
		if err != nil {
			return err
		}
		id, err := uuid.Parse(c.Param("regradeUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid regrade id")
		}
		scope, ok2, err := decodeRegradeScope(c)
		if !ok2 {
			return err
		}
		batch, err := service.ApplyRegrade(c.Request().Context(), actor, moduleID, scope.RegradeScope, scope.Reason, &id)
		if err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusOK, batch)
	}
}

func hRegradeReverse(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		if _, _, uuidErr := boardModuleUUIDs(c); uuidErr != nil {
			return uuidErr
		}
		id, err := uuid.Parse(c.Param("regradeUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid regrade id")
		}
		var body struct {
			Reason string `json:"reason"`
		}
		raw, _ := io.ReadAll(io.LimitReader(c.Request().Body, 16<<10))
		_ = json.Unmarshal(raw, &body)
		if err := service.ReverseRegrade(c.Request().Context(), actor, id, body.Reason); err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusOK, map[string]any{"reversed": true})
	}
}

// decodeRegradeScope reads and validates the scope body.
func decodeRegradeScope(c *echo.Context) (regradeBody, bool, error) {
	var body regradeBody
	raw, err := io.ReadAll(io.LimitReader(c.Request().Body, 64<<10))
	if err != nil {
		return body, false, writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		return body, false, writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
	}
	if len(body.RegradeScope.CorrectedPoints) == 0 {
		return body, false, writeProblem(c, http.StatusUnprocessableEntity, "VALIDATION_FAILED", "correctedPoints is required")
	}
	return body, true, nil
}

// regradeBody wraps the scope with routing flags.
type regradeBody struct {
	attackdefense.RegradeScope
	DryRun bool   `json:"dryRun,omitempty"`
	Reason string `json:"reason,omitempty"`
}

func boardModuleUUIDs(c *echo.Context) (uuid.UUID, uuid.UUID, error) {
	boardID, err := uuid.Parse(c.Param("boardUuid"))
	if err != nil {
		return uuid.Nil, uuid.Nil, writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid board id")
	}
	moduleID, err := uuid.Parse(c.Param("moduleUuid"))
	if err != nil {
		return uuid.Nil, uuid.Nil, writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid module id")
	}
	return boardID, moduleID, nil
}
