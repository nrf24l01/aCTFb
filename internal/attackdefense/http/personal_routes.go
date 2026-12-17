package http

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/attackdefense"
	"github.com/nrf24l01/actfb/internal/httpapi"
)

// RegisterPersonalRoutes mounts the personal A+D assignment routes:
// assignment ensure/get (creating the private repository at first authorized
// open), one-time repository tokens and manual run dispatch. Personal routes
// live under /api/v2/modules (participant-facing), not /admin.
func RegisterPersonalRoutes(e *echo.Echo, service *attackdefense.Service, git *attackdefense.GitService, auth httpapi.AccessTokenAuthenticator) {
	if e == nil || service == nil || git == nil {
		return
	}
	requireUser := httpapi.RequireUser(auth)
	base := "/api/v2/modules/:moduleUuid/attack-defense/personal"
	e.POST(base+"/assignment", hPersonalEnsure(service, git), requireUser)
	e.GET(base+"/assignment", hPersonalGet(service), requireUser)
	e.POST(base+"/repository-tokens", hPersonalIssueToken(service), requireUser)
	e.DELETE(base+"/repository-tokens/:tokenUuid", hPersonalRevokeToken(service), requireUser)
	e.POST(base+"/runs", hPersonalRun(service), requireUser)
	e.GET(base+"/runs", hPersonalAttempts(service), requireUser)
}

// hPersonalEnsure creates (or returns) the caller's private assignment and
// provisions the bare repository with the starter commit at first open.
func hPersonalEnsure(service *attackdefense.Service, git *attackdefense.GitService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		moduleID, err := uuid.Parse(c.Param("moduleUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid module id")
		}
		assignment, created, err := service.EnsurePersonalAssignmentWithRepo(c.Request().Context(), actor, moduleID, git)
		if err != nil {
			return writeADServiceError(c, err)
		}
		status := http.StatusOK
		if created {
			status = http.StatusCreated
		}
		return c.JSON(status, personalAssignmentJSON(assignment))
	}
}

// hPersonalGet returns the caller's own assignment.
func hPersonalGet(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		moduleID, err := uuid.Parse(c.Param("moduleUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid module id")
		}
		assignment, err := service.GetPersonalAssignment(c.Request().Context(), actor, moduleID)
		if err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusOK, personalAssignmentJSON(assignment))
	}
}

// hPersonalIssueToken mints one scoped expiring token; the plaintext rides
// exactly once in this response.
func hPersonalIssueToken(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		moduleID, err := uuid.Parse(c.Param("moduleUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid module id")
		}
		var body struct {
			TTLHours int `json:"ttlHours"`
		}
		_ = json.NewDecoder(c.Request().Body).Decode(&body)
		issued, err := service.IssuePersonalRepositoryToken(c.Request().Context(), actor, moduleID, time.Duration(body.TTLHours)*time.Hour)
		if err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusCreated, map[string]any{
			"token":     issued.Token,
			"tokenId":   issued.TokenID,
			"expiresAt": issued.ExpiresAt,
			"repoId":    issued.RepoID,
			"username":  issued.Username,
		})
	}
}

// hPersonalRevokeToken revokes one of the caller's tokens immediately.
func hPersonalRevokeToken(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		tokenID, err := uuid.Parse(c.Param("tokenUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid token id")
		}
		if err := service.RevokePersonalRepositoryToken(c.Request().Context(), actor, tokenID); err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusOK, map[string]any{"revoked": true})
	}
}

// hPersonalRun dispatches the manual run bound to the displayed commit.
func hPersonalRun(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		moduleID, err := uuid.Parse(c.Param("moduleUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid module id")
		}
		idempotency := c.Request().Header.Get("Idempotency-Key")
		if len(idempotency) < 16 || len(idempotency) > 128 {
			return writeProblem(c, http.StatusUnprocessableEntity, "VALIDATION_FAILED", "Idempotency-Key (16..128 chars) is required")
		}
		var body struct {
			ExpectedCommitSHA string `json:"expectedCommitSha"`
			Kind              string `json:"kind,omitempty"`
		}
		raw, readErr := io.ReadAll(io.LimitReader(c.Request().Body, 64<<10))
		if readErr != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		}
		if err := decodeStrict(raw, &body); err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		}
		started, err := service.StartPersonalRun(c.Request().Context(), actor, moduleID, attackdefense.PersonalRunRequest{
			ExpectedCommitSHA: body.ExpectedCommitSHA,
			IdempotencyKey:    idempotency,
			Kind:              body.Kind,
		})
		if err != nil {
			return writeADServiceError(c, err)
		}
		return c.JSON(http.StatusAccepted, map[string]any{
			"attemptId":      started.AttemptID,
			"attemptNo":      started.AttemptNo,
			"pinnedCommit":   started.PinnedCommit,
			"replay":         started.Replay,
		})
	}
}

// hPersonalAttempts lists the caller's own run attempts.
func hPersonalAttempts(service *attackdefense.Service) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		moduleID, err := uuid.Parse(c.Param("moduleUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid module id")
		}
		attempts, err := service.PersonalAttempts(c.Request().Context(), actor, moduleID, 25)
		if err != nil {
			return writeADServiceError(c, err)
		}
		items := make([]map[string]any, 0, len(attempts))
		for _, attempt := range attempts {
			items = append(items, map[string]any{
				"attemptId":  attempt.AttemptID,
				"attemptNo":  attempt.AttemptNo,
				"commitSha":  attempt.CommitSHA,
				"status":     attempt.Status,
				"startedAt":  attempt.StartedAt,
				"finishedAt": attempt.FinishedAt,
			})
		}
		return c.JSON(http.StatusOK, map[string]any{"items": items})
	}
}

func personalAssignmentJSON(a *attackdefense.PersonalAssignment) map[string]any {
	return map[string]any{
		"id":               a.ID,
		"moduleId":         a.ModuleID,
		"userId":           a.UserID,
		"repoId":           a.RepoID,
		"starterRevision":  a.StarterRevision,
		"branch":           a.Branch,
		"headSha":          a.HeadSHA,
		"lastTestedSha":    a.LastTestedSHA,
		"status":           a.Status,
		"createdAt":        a.CreatedAt,
	}
}

// writeADServiceError maps the attack-defense service errors onto the
// standard envelope.
func writeADServiceError(c *echo.Context, err error) error {
	var conflict *attackdefense.ConflictError
	switch {
	case errors.Is(err, attackdefense.ErrUnauthorized):
		return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	case errors.Is(err, attackdefense.ErrForbidden):
		return writeProblem(c, http.StatusForbidden, "FORBIDDEN", "Access denied")
	case errors.Is(err, attackdefense.ErrNotFound):
		return writeProblem(c, http.StatusNotFound, "NOT_FOUND", "Not found")
	case errors.As(err, &conflict):
		return c.JSON(http.StatusConflict, map[string]any{
			"code":       "EXPECTED_COMMIT_STALE",
			"message":    "The tested commit no longer matches the repository head.",
			"currentHead": conflict.CurrentHead,
		})
	default:
		return writeServiceError(c, err)
	}
}

