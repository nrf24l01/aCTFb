package http

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/artifact"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/httpapi"
)

// authAlias is the principal type.
type authAlias = authorization.Principal

// ArtifactService is the artifact surface the HTTP adapter uses.
type ArtifactService interface {
	StartUpload(ctx context.Context, actor authPrincipalA, input artifact.StartUploadInput) (*artifact.UploadSession, error)
	GetUpload(ctx context.Context, actor authPrincipalA, uploadID uuid.UUID) (*artifact.UploadSession, error)
	PutPart(ctx context.Context, actor authPrincipalA, uploadID uuid.UUID, index int, payload []byte) error
	CompleteUpload(ctx context.Context, actor authPrincipalA, uploadID uuid.UUID, input artifact.CompleteUploadInput) (*artifact.Artifact, error)
	AbortUpload(ctx context.Context, actor authPrincipalA, uploadID uuid.UUID) error
	ReconcileParts(ctx context.Context, uploadID uuid.UUID) ([]artifact.UploadPart, error)
}

// authPrincipalA is the principal shape (aliases authorization.Principal).
type authPrincipalA = authAlias

// RegisterArtifactRoutes mounts the resumable upload and artifact routes
// under /api/v2/admin. Enabled only when the artifact service is wired.
func RegisterArtifactRoutes(e *echo.Echo, service ArtifactService, auth httpapi.AccessTokenAuthenticator) {
	if e == nil || service == nil {
		return
	}
	requireUser := httpapi.RequireUser(auth)
	base := "/api/v2/admin/uploads"
	e.POST(base, hStartUpload(service), requireUser)
	e.GET(base+"/:uploadUuid", hGetUpload(service), requireUser)
	e.PUT(base+"/:uploadUuid/parts/:index", hPutPart(service), requireUser)
	e.GET(base+"/:uploadUuid/parts", hReconcileParts(service), requireUser)
	e.POST(base+"/:uploadUuid/complete", hCompleteUpload(service), requireUser)
	e.DELETE(base+"/:uploadUuid", hAbortUpload(service), requireUser)
}

func hStartUpload(service ArtifactService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		var body struct {
			Kind      string `json:"kind"`
			QuotaSize int64  `json:"quotaBytes"`
			ProjectID string `json:"projectId,omitempty"`
		}
		raw, _ := io.ReadAll(io.LimitReader(c.Request().Body, 16<<10))
		if err := json.Unmarshal(raw, &body); err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid request body")
		}
		input := artifact.StartUploadInput{Kind: artifact.UploadKind(body.Kind), QuotaSize: body.QuotaSize}
		switch input.Kind {
		case artifact.KindPackage, artifact.KindSource, artifact.KindDisk, artifact.KindAttachment:
		default:
			return writeProblem(c, http.StatusUnprocessableEntity, "VALIDATION_FAILED", "kind must be package, source, disk or attachment")
		}
		if body.ProjectID != "" {
			projectID, err := uuid.Parse(body.ProjectID)
			if err != nil {
				return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid projectId")
			}
			input.ProjectID = &projectID
		}
		session, err := service.StartUpload(c.Request().Context(), actor, input)
		if err != nil {
			return writeArtifactError(c, err)
		}
		return c.JSON(http.StatusCreated, map[string]any{
			"id": session.ID, "kind": session.Kind, "quotaSize": session.QuotaSize,
			"status": session.Status, "expiresAt": session.ExpiresAt,
		})
	}
}

func hGetUpload(service ArtifactService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		uploadID, err := uuid.Parse(c.Param("uploadUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid upload id")
		}
		session, err := service.GetUpload(c.Request().Context(), actor, uploadID)
		if err != nil {
			return writeArtifactError(c, err)
		}
		return c.JSON(http.StatusOK, map[string]any{
			"id": session.ID, "kind": session.Kind, "quotaSize": session.QuotaSize,
			"receivedBytes": session.ReceivedBytes, "status": session.Status,
			"expiresAt": session.ExpiresAt,
		})
	}
}

func hPutPart(service ArtifactService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		uploadID, err := uuid.Parse(c.Param("uploadUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid upload id")
		}
		index, err := strconv.Atoi(c.Param("index"))
		if err != nil || index < 0 || index > 10000 {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid part index")
		}
		payload, err := io.ReadAll(io.LimitReader(c.Request().Body, maxPartBytes+1))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Failed to read part")
		}
		if len(payload) > maxPartBytes {
			return writeProblem(c, http.StatusRequestEntityTooLarge, "PAYLOAD_TOO_LARGE", "Part exceeds the bound")
		}
		if len(payload) == 0 {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Empty part")
		}
		if err := service.PutPart(c.Request().Context(), actor, uploadID, index, payload); err != nil {
			return writeArtifactError(c, err)
		}
		return c.JSON(http.StatusOK, map[string]any{"index": index, "size": len(payload)})
	}
}

// maxPartBytes bounds one upload part (32 MiB).
const maxPartBytes = 32 << 20

func hReconcileParts(service ArtifactService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		uploadID, err := uuid.Parse(c.Param("uploadUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid upload id")
		}
		// Actor scoping: the reconciliation is part of a session read, so a
		// foreign session is indistinguishable from a missing one.
		if _, err := service.GetUpload(c.Request().Context(), actor, uploadID); err != nil {
			return writeArtifactError(c, err)
		}
		parts, err := service.ReconcileParts(c.Request().Context(), uploadID)
		if err != nil {
			return writeArtifactError(c, err)
		}
		items := make([]map[string]any, 0, len(parts))
		for _, part := range parts {
			items = append(items, map[string]any{"index": part.Index, "size": part.Size})
		}
		return c.JSON(http.StatusOK, map[string]any{"items": items})
	}
}

func hCompleteUpload(service ArtifactService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		uploadID, err := uuid.Parse(c.Param("uploadUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid upload id")
		}
		var body struct {
			MediaType string `json:"mediaType"`
			Source    string `json:"sourceKind"`
		}
		raw, _ := io.ReadAll(io.LimitReader(c.Request().Body, 16<<10))
		_ = json.Unmarshal(raw, &body)
		sourceKind := artifact.SourceKind(body.Source)
		switch sourceKind {
		case artifact.SourceUpload, artifact.SourceDisk, artifact.SourceOCIIngest:
		default:
			sourceKind = artifact.SourceUpload
		}
		art, err := service.CompleteUpload(c.Request().Context(), actor, uploadID, artifact.CompleteUploadInput{
			MediaType:  body.MediaType,
			SourceKind: sourceKind,
		})
		if err != nil {
			return writeArtifactError(c, err)
		}
		return c.JSON(http.StatusCreated, map[string]any{
			"id": art.ID, "digest": art.Digest, "mediaType": art.MediaType,
			"physicalBytes": art.PhysicalBytes, "virtualBytes": art.VirtualBytes,
			"state": art.State,
		})
	}
}

func hAbortUpload(service ArtifactService) echo.HandlerFunc {
	return func(c *echo.Context) error {
		actor, ok := httpapi.CurrentPrincipal(c)
		if !ok {
			return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
		}
		uploadID, err := uuid.Parse(c.Param("uploadUuid"))
		if err != nil {
			return writeProblem(c, http.StatusBadRequest, "VALIDATION_FAILED", "Invalid upload id")
		}
		if err := service.AbortUpload(c.Request().Context(), actor, uploadID); err != nil {
			return writeArtifactError(c, err)
		}
		return c.JSON(http.StatusOK, map[string]any{"aborted": true})
	}
}

// writeArtifactError maps artifact errors onto the standard envelope.
func writeArtifactError(c *echo.Context, err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, artifact.ErrUnauthorized):
		return writeProblem(c, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required")
	case errors.Is(err, artifact.ErrNotFound):
		return writeProblem(c, http.StatusNotFound, "NOT_FOUND", "Artifact or upload not found")
	case errors.Is(err, artifact.ErrDigestMismatch):
		return writeProblem(c, http.StatusUnprocessableEntity, "DIGEST_MISMATCH", "Content does not match the declared digest")
	case errors.Is(err, artifact.ErrWrongState):
		return writeProblem(c, http.StatusConflict, "UPLOAD_STATE", "Upload session is not in a compatible state")
	default:
		return writeProblem(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Internal error")
	}
}

// writeProblem emits the standard error envelope.
func writeProblem(c *echo.Context, status int, code, message string) error {
	return c.JSON(status, map[string]any{"code": code, "message": message})
}
