package plugins

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/events"
)

type recordingPublisher struct {
	published []events.Event
}

func (p *recordingPublisher) Publish(_ context.Context, event events.Event) error {
	p.published = append(p.published, event)
	return nil
}

func TestCoreProxyForwardsTokenIDToAuthorizer(t *testing.T) {
	ctx := context.Background()
	pluginID := ID("example.hello")
	permission := authorization.Permission("plugin.example.hello.view")
	registry := authorization.NewRegistry()
	if err := authorization.RegisterPluginPermissions(registry, string(pluginID), []authorization.PermissionDefinition{{
		Permission: permission,
		Scopes:     []authorization.PermissionScope{authorization.PermissionScopeBoard},
	}}); err != nil {
		t.Fatalf("register plugin permission: %v", err)
	}
	authorizer := &recordingCoreProxyAuthorizer{
		decision:    authorization.Decision{Allowed: true, Reason: "allowed"},
		permissions: authorization.BoardPermissions{Permissions: []authorization.Permission{permission}},
	}
	grants := &recordingCoreProxyGrants{granted: true}
	proxy := &CoreProxyService{authorizer: authorizer, grants: grants, registry: registry}
	userID := uuid.New()
	tokenID := uuid.New()
	boardID := uuid.New()
	identity := Identity{
		PluginID:     pluginID,
		Capabilities: []Capability{CapabilityBoardsRead},
		Permissions:  []authorization.Permission{permission},
	}
	scope := authorization.Scope{BoardID: boardID}
	delegation := Delegation{PluginID: pluginID, UserID: userID, TokenID: tokenID, Scope: scope}
	call := CallContext{Identity: identity, Delegation: delegation, UserID: userID, TokenID: tokenID, Scope: scope}

	decision, err := proxy.Authorize(ctx, call, permission)
	if err != nil || !decision.Allowed {
		t.Fatalf("Authorize = %+v, %v; want allowed", decision, err)
	}
	if authorizer.lastAuthorizePrincipal.UserID != userID || authorizer.lastAuthorizePrincipal.TokenID != tokenID {
		t.Fatalf("Authorize principal = %+v, want user=%s token=%s", authorizer.lastAuthorizePrincipal, userID, tokenID)
	}

	env := newTestEnv(t)
	proxyWithDB := &CoreProxyService{db: env.db, authorizer: authorizer, grants: grants, registry: registry}
	call.UserID = env.admin
	call.Delegation.UserID = env.admin
	call.Scope = authorization.Scope{BoardID: env.board}
	call.Delegation.Scope = call.Scope
	if _, err := proxyWithDB.BoardContext(ctx, call, env.board); err != nil {
		t.Fatalf("BoardContext: %v", err)
	}
	if authorizer.lastPermissionsPrincipal.UserID != env.admin || authorizer.lastPermissionsPrincipal.TokenID != tokenID {
		t.Fatalf("Permissions principal = %+v, want user=%s token=%s", authorizer.lastPermissionsPrincipal, env.admin, tokenID)
	}
}

func TestDelegationIssueForPrincipalCarriesTokenID(t *testing.T) {
	env := newTestEnv(t)
	ctx := context.Background()
	pluginID := ID("example.hello")
	if _, err := env.db.Pool.Exec(ctx, `
		INSERT INTO plugins (id, name, version, api_version, status, manifest, manifest_digest, package_path, installed_by)
		VALUES ($1, $1, '1.0.0', '1', 'enabled', '{}'::jsonb, 'test-digest', '/tmp/test-plugin', $2)
	`, string(pluginID), env.admin); err != nil {
		t.Fatalf("insert plugin: %v", err)
	}
	tokenID := uuid.New()
	scope := authorization.Scope{BoardID: env.board}
	delegation, err := env.manager.issuer.IssueForPrincipal(
		ctx,
		Identity{PluginID: pluginID},
		authorization.Principal{UserID: env.admin, TokenID: tokenID},
		scope,
		5*time.Minute,
	)
	if err != nil {
		t.Fatalf("IssueForPrincipal: %v", err)
	}
	if delegation.TokenID != tokenID {
		t.Fatalf("issued delegation token id = %s, want %s", delegation.TokenID, tokenID)
	}
	verified, err := env.manager.issuer.Verify(ctx, delegation.Token)
	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	if verified.UserID != env.admin || verified.TokenID != tokenID || verified.Scope.BoardID != env.board {
		t.Fatalf("verified delegation = %+v, want user=%s token=%s board=%s", verified, env.admin, tokenID, env.board)
	}
}

type recordingCoreProxyAuthorizer struct {
	lastAuthorizePrincipal   authorization.Principal
	lastPermissionsPrincipal authorization.Principal
	decision                 authorization.Decision
	permissions              authorization.BoardPermissions
}

func (r *recordingCoreProxyAuthorizer) Authorize(
	_ context.Context,
	principal authorization.Principal,
	_ authorization.Permission,
	_ authorization.Scope,
) (authorization.Decision, error) {
	r.lastAuthorizePrincipal = principal
	return r.decision, nil
}

func (r *recordingCoreProxyAuthorizer) Permissions(
	_ context.Context,
	principal authorization.Principal,
	_ uuid.UUID,
) (authorization.BoardPermissions, error) {
	r.lastPermissionsPrincipal = principal
	return r.permissions, nil
}

type recordingCoreProxyGrants struct {
	granted bool
}

func (r *recordingCoreProxyGrants) HasGrant(
	context.Context,
	uuid.UUID,
	authorization.Permission,
	authorization.Scope,
) (bool, error) {
	return r.granted, nil
}

func TestCoreProxyPublishEventNamespaceAndScope(t *testing.T) {
	registry := events.CoreRegistry()
	if err := registry.RegisterPlugin("example.hello", "plugin.example.hello.ping"); err != nil {
		t.Fatal(err)
	}
	publisher := &recordingPublisher{}
	proxy := &CoreProxyService{eventRegistry: registry, publisher: publisher}
	userID := uuid.New()
	boardID := uuid.New()
	identity := Identity{PluginID: "example.hello", Capabilities: []Capability{CapabilityEventsSubscribe}}
	delegation := Delegation{PluginID: "example.hello", UserID: userID, Scope: authorization.Scope{BoardID: boardID}}
	call := CallContext{Identity: identity, Delegation: delegation, UserID: userID, Scope: delegation.Scope}

	coreEvent := events.Event{
		ID: uuid.New(), Type: events.EventSubmissionJudged, BoardID: &boardID,
		Payload: json.RawMessage(`{}`),
	}
	if err := proxy.PublishEvent(context.Background(), call, coreEvent); err == nil {
		t.Fatal("plugins must never publish core submission events")
	}

	undeclared := events.Event{
		ID: uuid.New(), Type: "plugin.example.hello.undeclared", BoardID: &boardID,
		Payload: json.RawMessage(`{}`),
	}
	if err := proxy.PublishEvent(context.Background(), call, undeclared); err == nil {
		t.Fatal("undeclared plugin event must be rejected")
	}

	forgedBoard := uuid.New()
	forged := events.Event{
		ID: uuid.New(), Type: "plugin.example.hello.ping", BoardID: &forgedBoard,
		Payload: json.RawMessage(`{"ok":true}`),
	}
	if err := proxy.PublishEvent(context.Background(), call, forged); err == nil {
		t.Fatal("event board outside delegation scope must be rejected")
	}

	otherUser := uuid.New()
	forgedSubject := events.Event{
		ID: uuid.New(), Type: "plugin.example.hello.ping", BoardID: &boardID,
		SubjectType: events.SubjectTypeUser, SubjectID: &otherUser,
		Payload: json.RawMessage(`{"ok":true}`),
	}
	if err := proxy.PublishEvent(context.Background(), call, forgedSubject); err == nil {
		t.Fatal("forged subject identity must be rejected")
	}

	valid := events.Event{
		ID: uuid.New(), Type: "plugin.example.hello.ping", BoardID: &boardID,
		SubjectType: events.SubjectTypeUser, SubjectID: &userID,
		Payload: json.RawMessage(`{"ok":true}`),
	}
	if err := proxy.PublishEvent(context.Background(), call, valid); err != nil {
		t.Fatalf("valid plugin event rejected: %v", err)
	}
	if len(publisher.published) != 1 || publisher.published[0].Type != valid.Type {
		t.Fatalf("published = %#v", publisher.published)
	}

	noCapability := call
	noCapability.Identity = Identity{PluginID: "example.hello"}
	if err := proxy.PublishEvent(context.Background(), noCapability, valid); err == nil {
		t.Fatal("event publication requires the approved capability")
	}
}
