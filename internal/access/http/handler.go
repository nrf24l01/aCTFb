// Package http exposes only the global access-group and admin-user routes.
// Board audience/team routes remain in internal/boards/http and call AccessService.
package http

import (
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v5"

	"github.com/nrf24l01/actfb/internal/access"
	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/authtokens"
	"github.com/nrf24l01/actfb/internal/httpapi"
)

// Handler maps the global admin access-group and user contracts.
type Handler struct {
	service       *access.AccessService
	apiTokens     *access.ApiTokenService
	permissions   authorization.PermissionRegistry
	authenticator httpapi.AccessTokenAuthenticator
}

// NewHandler constructs the access HTTP adapter using the shared bearer
// authenticator. apiTokens and permissions back the admin API-token routes and
// the core-only permission catalog.
func NewHandler(
	service *access.AccessService,
	apiTokens *access.ApiTokenService,
	permissions authorization.PermissionRegistry,
	authenticator httpapi.AccessTokenAuthenticator,
) *Handler {
	return &Handler{
		service:       service,
		apiTokens:     apiTokens,
		permissions:   permissions,
		authenticator: authenticator,
	}
}

// RegisterRoutes wires the global access-group and admin-user routes.
func (h *Handler) RegisterRoutes(e *echo.Echo) {
	auth := httpapi.RequireUser(h.authenticator)

	e.GET("/api/v2/admin/access-groups", h.ListAccessGroups, auth)
	e.POST("/api/v2/admin/access-groups", h.CreateAccessGroup, auth)
	e.GET("/api/v2/admin/access-groups/:groupUuid", h.GetAccessGroup, auth)
	e.PATCH("/api/v2/admin/access-groups/:groupUuid", h.UpdateAccessGroup, auth)
	e.DELETE("/api/v2/admin/access-groups/:groupUuid", h.DeleteAccessGroup, auth)

	e.GET("/api/v2/admin/access-groups/:groupUuid/members", h.ListGroupMembers, auth)
	e.POST("/api/v2/admin/access-groups/:groupUuid/members", h.AddGroupMember, auth)
	e.DELETE("/api/v2/admin/access-groups/:groupUuid/members/:userUuid", h.RemoveGroupMember, auth)

	e.GET("/api/v2/admin/users", h.ListUsers, auth)
	e.POST("/api/v2/admin/users", h.CreateUser, auth)
	e.GET("/api/v2/admin/users/:userUuid", h.GetUser, auth)
	e.PATCH("/api/v2/admin/users/:userUuid", h.UpdateUser, auth)

	e.POST("/api/v2/admin/users/:userUuid/api-tokens", h.CreateApiToken, auth)
	e.GET("/api/v2/admin/users/:userUuid/api-tokens", h.ListApiTokens, auth)
	e.DELETE("/api/v2/admin/api-tokens/:tokenUuid", h.RevokeApiToken, auth)
	e.GET("/api/v2/admin/permissions", h.ListPermissions, auth)

	e.GET("/api/v2/admin/user-search", h.SearchUsers, auth)
	e.GET("/api/v2/admin/boards/:boardUuid/user-search", h.SearchBoardUsers, auth)
	e.GET("/api/v2/admin/boards/:boardUuid/team-search", h.SearchBoardTeams, auth)
	e.GET("/api/v2/boards/:boardUuid/team/roster-search", h.SearchCaptainRoster, auth)
}

func (h *Handler) ListAccessGroups(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	limit, offset, problem := pageParams(c)
	if problem != nil {
		return problem.write(c)
	}
	page, err := h.service.ListAccessGroups(c.Request().Context(), principal, access.ListQuery{
		Limit: limit, Offset: offset, Query: c.QueryParam("query"),
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	response := accessGroupsResponse{
		Items:  make([]accessGroupResponse, 0, len(page.Items)),
		Limit:  int64(limit),
		Offset: int64(offset),
		Total:  int64(page.Total),
	}
	for _, group := range page.Items {
		response.Items = append(response.Items, accessGroupResponseFrom(group))
	}
	return c.JSON(http.StatusOK, response)
}

func (h *Handler) CreateAccessGroup(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	var req accessGroupCreateRequest
	if problem := bindJSON(c, &req); problem != nil {
		return problem.write(c)
	}
	if strings.TrimSpace(req.Name) == "" {
		return validationProblem("name", "name is required", "REQUIRED").write(c)
	}
	group, err := h.service.CreateAccessGroup(c.Request().Context(), principal, req.Name)
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusCreated, accessGroupResponseFrom(*group))
}

func (h *Handler) GetAccessGroup(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	id, problem := pathUUID(c, "groupUuid")
	if problem != nil {
		return problem.write(c)
	}
	group, err := h.service.GetAccessGroup(c.Request().Context(), principal, id)
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, accessGroupResponseFrom(*group))
}

func (h *Handler) UpdateAccessGroup(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	id, problem := pathUUID(c, "groupUuid")
	if problem != nil {
		return problem.write(c)
	}
	var req accessGroupPatchRequest
	if problem := bindJSON(c, &req); problem != nil {
		return problem.write(c)
	}
	if req.Name == nil {
		return validationProblem("body", "At least one field is required", "REQUIRED").write(c)
	}
	name := strings.TrimSpace(*req.Name)
	if name == "" {
		return validationProblem("name", "name is required", "REQUIRED").write(c)
	}
	group, err := h.service.UpdateAccessGroup(c.Request().Context(), principal, id, name)
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, accessGroupResponseFrom(*group))
}

func (h *Handler) DeleteAccessGroup(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	id, problem := pathUUID(c, "groupUuid")
	if problem != nil {
		return problem.write(c)
	}
	if err := h.service.DeleteAccessGroup(c.Request().Context(), principal, id); err != nil {
		return h.writeServiceError(c, err)
	}
	return c.NoContent(http.StatusNoContent)
}

func (h *Handler) ListUsers(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	limit, offset, problem := pageParams(c)
	if problem != nil {
		return problem.write(c)
	}
	page, err := h.service.ListUsers(c.Request().Context(), principal, access.ListQuery{
		Limit: limit, Offset: offset, Query: c.QueryParam("query"),
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	response := adminUsersResponse{
		Items:  make([]adminUserResponse, 0, len(page.Items)),
		Limit:  int64(limit),
		Offset: int64(offset),
		Total:  int64(page.Total),
	}
	for _, user := range page.Items {
		response.Items = append(response.Items, adminUserResponseFrom(user))
	}
	return c.JSON(http.StatusOK, response)
}

func (h *Handler) CreateUser(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	var req adminUserCreateRequest
	if problem := bindJSON(c, &req); problem != nil {
		return problem.write(c)
	}
	if problem := validateAdminUserCreate(req); problem != nil {
		return problem.write(c)
	}
	groupIDs, problem := parseUUIDList(req.AccessGroupUUIDs, "accessGroupUuids")
	if problem != nil {
		return problem.write(c)
	}
	user, err := h.service.CreateUser(c.Request().Context(), principal, access.AdminUserInput{
		Email:            req.Email,
		Username:         req.Username,
		Password:         req.Password,
		EmailVerified:    req.EmailVerified,
		Disabled:         req.Disabled,
		Roles:            req.Roles,
		AccessGroupUUIDs: groupIDs,
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusCreated, adminUserResponseFrom(*user))
}

func (h *Handler) GetUser(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	id, problem := pathUUID(c, "userUuid")
	if problem != nil {
		return problem.write(c)
	}
	user, err := h.service.GetUser(c.Request().Context(), principal, id)
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, adminUserResponseFrom(*user))
}

func (h *Handler) UpdateUser(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	id, problem := pathUUID(c, "userUuid")
	if problem != nil {
		return problem.write(c)
	}
	var req adminUserPatchRequest
	if problem := bindJSON(c, &req); problem != nil {
		return problem.write(c)
	}
	patch, problem := req.toPatch()
	if problem != nil {
		return problem.write(c)
	}
	user, err := h.service.UpdateUser(c.Request().Context(), principal, id, patch)
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, adminUserResponseFrom(*user))
}

// SearchUsers is the global-admin picker search. It returns the same bounded
// page shape as the group member list.
func (h *Handler) SearchUsers(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	limit, offset, problem := pageParams(c)
	if problem != nil {
		return problem.write(c)
	}
	page, err := h.service.SearchUsers(c.Request().Context(), principal, access.ListQuery{
		Limit: limit, Offset: offset, Query: c.QueryParam("query"),
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, userDirectoryResponseFrom(page, limit, offset))
}

// SearchBoardUsers is the board-scoped picker. The service enforces live
// board.participants.manage and audits the read; no participant may call it.
func (h *Handler) SearchBoardUsers(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	boardID, problem := pathUUID(c, "boardUuid")
	if problem != nil {
		return problem.write(c)
	}
	limit, offset, problem := pageParams(c)
	if problem != nil {
		return problem.write(c)
	}
	scope := c.QueryParam("scope")
	if _, ok := access.NormalizeUserSearchScope(scope); !ok {
		return validationProblem("scope", "must be PARTICIPANTS or DIRECTORY", "INVALID_VALUE").write(c)
	}
	page, err := h.service.SearchBoardUsers(c.Request().Context(), principal, boardID, scope, access.ListQuery{
		Limit: limit, Offset: offset, Query: c.QueryParam("query"),
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, userDirectoryResponseFrom(page, limit, offset))
}

// ListGroupMembers returns one access group's membership to a global admin.
func (h *Handler) ListGroupMembers(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	groupID, problem := pathUUID(c, "groupUuid")
	if problem != nil {
		return problem.write(c)
	}
	limit, offset, problem := pageParams(c)
	if problem != nil {
		return problem.write(c)
	}
	page, err := h.service.ListAccessGroupMembers(c.Request().Context(), principal, groupID, access.ListQuery{
		Limit: limit, Offset: offset, Query: c.QueryParam("query"),
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, groupMemberResponseFrom(page, limit, offset))
}

// AddGroupMember adds one user to a group with a transactional audit event.
func (h *Handler) AddGroupMember(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	groupID, problem := pathUUID(c, "groupUuid")
	if problem != nil {
		return problem.write(c)
	}
	var req groupMemberAddRequest
	if problem := bindJSON(c, &req); problem != nil {
		return problem.write(c)
	}
	userID, err := uuid.Parse(strings.TrimSpace(req.UserUUID))
	if err != nil {
		return validationProblem("userUuid", "userUuid is required", "REQUIRED").write(c)
	}
	if err := h.service.AddAccessGroupMember(c.Request().Context(), principal, groupID, userID); err != nil {
		return h.writeServiceError(c, err)
	}
	return c.NoContent(http.StatusCreated)
}

// RemoveGroupMember removes one user from a group with a transactional audit.
func (h *Handler) RemoveGroupMember(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	groupID, problem := pathUUID(c, "groupUuid")
	if problem != nil {
		return problem.write(c)
	}
	userID, problem := pathUUID(c, "userUuid")
	if problem != nil {
		return problem.write(c)
	}
	if err := h.service.RemoveAccessGroupMember(c.Request().Context(), principal, groupID, userID); err != nil {
		return h.writeServiceError(c, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// SearchBoardTeams is the board-scoped team picker used by team audiences.
func (h *Handler) SearchBoardTeams(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	boardID, problem := pathUUID(c, "boardUuid")
	if problem != nil {
		return problem.write(c)
	}
	limit, offset, problem := pageParams(c)
	if problem != nil {
		return problem.write(c)
	}
	page, err := h.service.SearchBoardTeams(c.Request().Context(), principal, boardID, access.ListQuery{
		Limit: limit, Offset: offset, Query: c.QueryParam("query"),
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, teamDirectoryResponseFrom(page, limit, offset))
}

// SearchCaptainRoster is the captain-only eligible-participant search. It never
// returns email addresses and never requires a staff permission.
func (h *Handler) SearchCaptainRoster(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	boardID, problem := pathUUID(c, "boardUuid")
	if problem != nil {
		return problem.write(c)
	}
	limit, offset, problem := pageParams(c)
	if problem != nil {
		return problem.write(c)
	}
	page, err := h.service.SearchCaptainRoster(c.Request().Context(), principal, boardID, access.ListQuery{
		Limit: limit, Offset: offset, Query: c.QueryParam("query"),
	})
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusOK, captainRosterResponseFrom(page, limit, offset))
}

type adminApiTokenGrantRequest struct {
	Permission string  `json:"permission"`
	BoardUUID  *string `json:"boardUuid"`
	ModuleUUID *string `json:"moduleUuid"`
}

type adminApiTokenCreateRequest struct {
	Name      string                      `json:"name"`
	Grants    []adminApiTokenGrantRequest `json:"grants"`
	ExpiresAt *string                     `json:"expiresAt"`
}

type adminApiTokenGrantResponse struct {
	Permission string  `json:"permission"`
	BoardUUID  *string `json:"boardUuid"`
	ModuleUUID *string `json:"moduleUuid"`
}

type adminApiTokenResponse struct {
	UUID       string                       `json:"uuid"`
	Name       string                       `json:"name"`
	Prefix     string                       `json:"prefix"`
	Grants     []adminApiTokenGrantResponse `json:"grants"`
	CreatedAt  time.Time                    `json:"createdAt"`
	ExpiresAt  *time.Time                   `json:"expiresAt"`
	LastUsedAt *time.Time                   `json:"lastUsedAt"`
	RevokedAt  *time.Time                   `json:"revokedAt"`
}

type adminApiTokensResponse struct {
	Items []adminApiTokenResponse `json:"items"`
}

type adminApiTokenCreatedResponse struct {
	UUID      string                       `json:"uuid"`
	Name      string                       `json:"name"`
	Secret    string                       `json:"secret"`
	Grants    []adminApiTokenGrantResponse `json:"grants"`
	ExpiresAt *time.Time                   `json:"expiresAt"`
}

type permissionCatalogEntryResponse struct {
	Permission  string   `json:"permission"`
	Scopes      []string `json:"scopes"`
	Source      string   `json:"source"`
	Description string   `json:"description"`
}

type permissionCatalogResponse struct {
	Items []permissionCatalogEntryResponse `json:"items"`
}

func (r adminApiTokenCreateRequest) toInput(holderID uuid.UUID) (access.CreateApiTokenInput, *apiProblem) {
	input := access.CreateApiTokenInput{HolderUserID: holderID}
	name := strings.TrimSpace(r.Name)
	if name == "" {
		return input, validationProblem("name", "name is required", "INVALID_VALUE")
	}
	if len(name) > 128 {
		return input, validationProblem("name", "name must be at most 128 characters", "INVALID_VALUE")
	}
	if len(r.Grants) < 1 || len(r.Grants) > 64 {
		return input, validationProblem("grants", "grants must contain between 1 and 64 entries", "INVALID_VALUE")
	}
	grants := make([]authtokens.TokenGrant, 0, len(r.Grants))
	for _, raw := range r.Grants {
		permission := strings.TrimSpace(raw.Permission)
		if permission == "" {
			return input, validationProblem("grants", "permission is required", "INVALID_VALUE")
		}
		grant := authtokens.TokenGrant{Permission: permission}
		if raw.BoardUUID != nil {
			value := strings.TrimSpace(*raw.BoardUUID)
			if value != "" {
				boardID, err := uuid.Parse(value)
				if err != nil {
					return input, validationProblem("grants", "Invalid boardUuid", "INVALID_FORMAT")
				}
				grant.BoardID = &boardID
			}
		}
		if raw.ModuleUUID != nil {
			value := strings.TrimSpace(*raw.ModuleUUID)
			if value != "" {
				moduleID, err := uuid.Parse(value)
				if err != nil {
					return input, validationProblem("grants", "Invalid moduleUuid", "INVALID_FORMAT")
				}
				grant.ModuleID = &moduleID
			}
		}
		grants = append(grants, grant)
	}
	if r.ExpiresAt != nil {
		value := strings.TrimSpace(*r.ExpiresAt)
		if value != "" {
			parsed, err := time.Parse(time.RFC3339, value)
			if err != nil {
				return input, validationProblem("expiresAt", "expiresAt must be an RFC3339 date-time", "INVALID_FORMAT")
			}
			utc := parsed.UTC()
			input.ExpiresAt = &utc
		}
	}
	input.Name = name
	input.Grants = grants
	return input, nil
}

func apiTokenPrefix(tokenID uuid.UUID) string {
	runes := []rune("actfb_" + tokenID.String() + "_")
	if len(runes) > 12 {
		runes = runes[:12]
	}
	return string(runes)
}

func apiTokenGrantResponsesFrom(grants []authtokens.TokenGrant) []adminApiTokenGrantResponse {
	out := make([]adminApiTokenGrantResponse, 0, len(grants))
	for _, grant := range grants {
		item := adminApiTokenGrantResponse{Permission: grant.Permission}
		if grant.BoardID != nil {
			value := grant.BoardID.String()
			item.BoardUUID = &value
		}
		if grant.ModuleID != nil {
			value := grant.ModuleID.String()
			item.ModuleUUID = &value
		}
		out = append(out, item)
	}
	return out
}

func apiTokenTimePtr(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	utc := value.UTC()
	return &utc
}

func adminApiTokenResponseFrom(token authtokens.Token) adminApiTokenResponse {
	return adminApiTokenResponse{
		UUID:       token.ID.String(),
		Name:       token.Name,
		Prefix:     apiTokenPrefix(token.ID),
		Grants:     apiTokenGrantResponsesFrom(token.Grants),
		CreatedAt:  token.CreatedAt.UTC(),
		ExpiresAt:  apiTokenTimePtr(token.ExpiresAt),
		LastUsedAt: apiTokenTimePtr(token.LastUsedAt),
		RevokedAt:  apiTokenTimePtr(token.RevokedAt),
	}
}

func adminApiTokenCreatedResponseFrom(created access.CreatedApiToken) adminApiTokenCreatedResponse {
	return adminApiTokenCreatedResponse{
		UUID:      created.ID.String(),
		Name:      created.Name,
		Secret:    created.Secret,
		Grants:    apiTokenGrantResponsesFrom(created.Grants),
		ExpiresAt: apiTokenTimePtr(created.ExpiresAt),
	}
}

// CreateApiToken mints an API token for the holder user and returns the
// plaintext secret exactly once.
func (h *Handler) CreateApiToken(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	holderID, problem := pathUUID(c, "userUuid")
	if problem != nil {
		return problem.write(c)
	}
	var req adminApiTokenCreateRequest
	if problem := bindJSON(c, &req); problem != nil {
		return problem.write(c)
	}
	input, problem := req.toInput(holderID)
	if problem != nil {
		return problem.write(c)
	}
	created, err := h.apiTokens.CreateApiToken(c.Request().Context(), principal, input)
	if err != nil {
		return h.writeServiceError(c, err)
	}
	return c.JSON(http.StatusCreated, adminApiTokenCreatedResponseFrom(*created))
}

// ListApiTokens returns every token for the holder without any secret material.
func (h *Handler) ListApiTokens(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	holderID, problem := pathUUID(c, "userUuid")
	if problem != nil {
		return problem.write(c)
	}
	tokens, err := h.apiTokens.ListApiTokens(c.Request().Context(), principal, holderID)
	if err != nil {
		return h.writeServiceError(c, err)
	}
	response := adminApiTokensResponse{Items: make([]adminApiTokenResponse, 0, len(tokens))}
	for _, token := range tokens {
		response.Items = append(response.Items, adminApiTokenResponseFrom(token))
	}
	return c.JSON(http.StatusOK, response)
}

// RevokeApiToken revokes a token idempotently.
func (h *Handler) RevokeApiToken(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	tokenID, problem := pathUUID(c, "tokenUuid")
	if problem != nil {
		return problem.write(c)
	}
	if err := h.apiTokens.RevokeApiToken(c.Request().Context(), principal, tokenID); err != nil {
		return h.writeServiceError(c, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// ListPermissions returns the grantable core permission catalog for the token
// picker. Plugin permissions are excluded from API-token grants.
func (h *Handler) ListPermissions(c *echo.Context) error {
	noStore(c)
	principal, ok := httpapi.CurrentPrincipal(c)
	if !ok {
		return writeProblem(c, http.StatusUnauthorized, errorCodeUnauthorized, "Authentication required")
	}
	if err := h.apiTokens.RequireManage(c.Request().Context(), principal); err != nil {
		return h.writeServiceError(c, err)
	}
	if h.permissions == nil {
		return h.writeServiceError(c, access.ErrNoAuthorizer)
	}
	response := permissionCatalogResponse{Items: make([]permissionCatalogEntryResponse, 0, len(authorization.AllPermissions))}
	for _, definition := range h.permissions.List() {
		if definition.Source != "core" {
			continue
		}
		scopes := make([]string, 0, len(definition.Scopes))
		for _, scope := range definition.Scopes {
			scopes = append(scopes, string(scope))
		}
		response.Items = append(response.Items, permissionCatalogEntryResponse{
			Permission:  string(definition.Permission),
			Scopes:      scopes,
			Source:      definition.Source,
			Description: definition.Description,
		})
	}
	return c.JSON(http.StatusOK, response)
}
