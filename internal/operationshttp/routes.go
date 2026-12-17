package operationshttp

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/httpapi"
)

// Errors shared by the service.
var (
	ErrUnauthorized = errors.New("operations: unauthorized")
	ErrNotFound     = errors.New("operations: not found")
	ErrForbidden    = errors.New("operations: forbidden")
)

// RegisterRoutes mounts the operation read/cancel routes.
func RegisterRoutes(e *echo.Echo, service *Service, auth httpapi.AccessTokenAuthenticator) {
	if e == nil || service == nil {
		return
	}
	requireUser := httpapi.RequireUser(auth)
	base := "/api/v2/operations"
	e.GET(base+"/:operationUuid", hGet(service), requireUser)
	e.GET(base+"/:operationUuid/logs", hLogs(service), requireUser)
	e.POST(base+"/:operationUuid/cancel", hCancel(service), requireUser)
}

func hGet(service *Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		id, err := uuid.Parse(c.Param("operationUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid operation id")
		}
		op, err := service.Get(c.Request().Context(), actor, id)
		if err != nil {
			return writeOperationError(c, err)
		}
		return c.JSON(http.StatusOK, op)
	}
}

func hLogs(service *Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		id, err := uuid.Parse(c.Param("operationUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid operation id")
		}
		cursor := int64(0)
		if raw := c.QueryParam("cursor"); raw != "" {
			parsed, convErr := strconv.ParseInt(raw, 10, 64)
			if convErr != nil || parsed < 0 {
				return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid cursor")
			}
			cursor = parsed
		}
		page, err := service.Logs(c.Request().Context(), actor, id, cursor, 100)
		if err != nil {
			return writeOperationError(c, err)
		}
		return c.JSON(http.StatusOK, page)
	}
}

func hCancel(service *Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		id, err := uuid.Parse(c.Param("operationUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid operation id")
		}
		if err := service.Cancel(c.Request().Context(), actor, id); err != nil {
			return writeOperationError(c, err)
		}
		return c.JSON(http.StatusOK, map[string]any{"canceled": true})
	}
}

func writeProblem(c *echo.Context, status int, code, message string) error {
	return c.JSON(status, map[string]any{"code": code, "message": message})
}

func writeOperationError(c *echo.Context, err error) error {
	switch {
	case errors.Is(err, ErrUnauthorized):
		return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	case errors.Is(err, ErrNotFound), errors.Is(err, context.Canceled):
		return writeProblem(c, http.StatusNotFound, "NOT_FOUND", "Operation not found")
	default:
		return writeProblem(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Internal error")
	}
}

var _ = authorization.Principal{}
