package http

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/project"
	oapimodels "github.com/nrf24l01/actfb/internal/generated/openapi/models"
)

// Problem writers follow the standard error envelope. They mirror the
// deployment template adapter helpers for this package.

func writeUnauthorized(c *echo.Context) error {
	return writeProblem(c, http.StatusUnauthorized, oapimodels.ErrorCodeUNAUTHORIZED, "Authentication required")
}

func writeProblem(c *echo.Context, status int, code oapimodels.ErrorCode, message string) error {
	return c.JSON(status, map[string]any{
		"code":    string(code),
		"message": message,
	})
}

func writeServiceError(c *echo.Context, err error) error {
	switch {
	case errors.Is(err, project.ErrUnauthorized):
		return writeProblem(c, http.StatusUnauthorized, oapimodels.ErrorCodeUNAUTHORIZED, "Authentication required")
	case errors.Is(err, project.ErrForbidden):
		return writeProblem(c, http.StatusForbidden, oapimodels.ErrorCodeFORBIDDEN, "Access denied")
	case errors.Is(err, project.ErrNotFound):
		return writeProblem(c, http.StatusNotFound, oapimodels.ErrorCode("NOT_FOUND"), "Project not found")
	case errors.Is(err, project.ErrProjectExists):
		return writeProblem(c, http.StatusConflict, oapimodels.ErrorCodeVALIDATIONFAILED, "Project slug already exists")
	case errors.Is(err, project.ErrStaleRevision):
		return writeProblem(c, http.StatusConflict, oapimodels.ErrorCodeVALIDATIONFAILED, "Stale revision; reload and retry")
	case errors.Is(err, project.ErrDraftDirty):
		return writeProblem(c, http.StatusConflict, oapimodels.ErrorCodeVALIDATIONFAILED, "Draft is empty or out of date")
	case errors.Is(err, project.ErrValidation):
		return writeProblem(c, http.StatusUnprocessableEntity, oapimodels.ErrorCodeVALIDATIONFAILED, err.Error())
	case errors.Is(err, project.ErrNoDatabase):
		return writeProblem(c, http.StatusInternalServerError, oapimodels.ErrorCodeINTERNALERROR, "Internal error")
	default:
		return writeProblem(c, http.StatusInternalServerError, oapimodels.ErrorCodeINTERNALERROR, "Internal error")
	}
}
