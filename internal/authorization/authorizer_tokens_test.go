package authorization

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
)

type fakeTokenGrantKey struct {
	tokenID    uuid.UUID
	permission string
	boardID    uuid.UUID
	hasBoard   bool
	moduleID   uuid.UUID
	hasModule  bool
}

func newFakeTokenGrantKey(tokenID uuid.UUID, permission Permission, boardID, moduleID *uuid.UUID) fakeTokenGrantKey {
	key := fakeTokenGrantKey{tokenID: tokenID, permission: string(permission)}
	if boardID != nil {
		key.boardID = *boardID
		key.hasBoard = true
	}
	if moduleID != nil {
		key.moduleID = *moduleID
		key.hasModule = true
	}
	return key
}

type fakeTokenGrantChecker struct {
	grants map[fakeTokenGrantKey]bool
	err    error
	calls  int
}

func (f *fakeTokenGrantChecker) HasTokenGrant(
	ctx context.Context,
	tokenID uuid.UUID,
	permission string,
	boardID, moduleID *uuid.UUID,
) (bool, error) {
	f.calls++
	if f.err != nil {
		return false, f.err
	}
	key := fakeTokenGrantKey{tokenID: tokenID, permission: permission}
	if boardID != nil {
		key.boardID = *boardID
		key.hasBoard = true
	}
	if moduleID != nil {
		key.moduleID = *moduleID
		key.hasModule = true
	}
	return f.grants[key], nil
}

func TestAuthorizerTokenGrantIntersection(t *testing.T) {
	db := newTestDB(t)
	f := seedFixture(t, db)
	ctx := context.Background()
	tokenID := uuid.New()
	moduleX := f.ModuleX
	errChecker := errors.New("token grant lookup failed")

	tests := []struct {
		name        string
		userID      uuid.UUID
		permission  Permission
		scope       Scope
		tokenID     uuid.UUID
		grants      []fakeTokenGrantKey
		checkerErr  error
		wantAllowed bool
		wantReason  string
		wantCalls   int
		wantErr     error
	}{
		{
			name:       "holder allowed and token grant matches scope",
			userID:     f.OwnerA,
			permission: PermissionBoardUpdate,
			scope:      Scope{BoardID: f.BoardA},
			tokenID:    tokenID,
			grants: []fakeTokenGrantKey{
				newFakeTokenGrantKey(tokenID, PermissionBoardUpdate, &f.BoardA, nil),
			},
			wantAllowed: true,
			wantReason:  "allowed",
			wantCalls:   1,
		},
		{
			name:       "holder allowed and token grant matches module scope",
			userID:     f.OwnerA,
			permission: PermissionModuleTasksManage,
			scope:      Scope{BoardID: f.BoardA, ModuleID: &moduleX},
			tokenID:    tokenID,
			grants: []fakeTokenGrantKey{
				newFakeTokenGrantKey(tokenID, PermissionModuleTasksManage, &f.BoardA, &moduleX),
			},
			wantAllowed: true,
			wantReason:  "allowed",
			wantCalls:   1,
		},
		{
			name:       "holder allowed but token grant only for a different board",
			userID:     f.OwnerA,
			permission: PermissionBoardUpdate,
			scope:      Scope{BoardID: f.BoardA},
			tokenID:    tokenID,
			grants: []fakeTokenGrantKey{
				newFakeTokenGrantKey(tokenID, PermissionBoardUpdate, &f.BoardB, nil),
			},
			wantAllowed: false,
			wantReason:  "denied by token grants",
			wantCalls:   1,
		},
		{
			name:       "holder denied with token grant present cannot widen",
			userID:     f.Outsider,
			permission: PermissionBoardRead,
			scope:      Scope{BoardID: f.BoardA},
			tokenID:    tokenID,
			grants: []fakeTokenGrantKey{
				newFakeTokenGrantKey(tokenID, PermissionBoardRead, &f.BoardA, nil),
			},
			wantAllowed: false,
			wantReason:  "denied",
			wantCalls:   1,
		},
		{
			name:        "jwt principal with zero token id skips token checker",
			userID:      f.OwnerA,
			permission:  PermissionBoardUpdate,
			scope:       Scope{BoardID: f.BoardA},
			tokenID:     uuid.Nil,
			checkerErr:  errChecker,
			wantAllowed: true,
			wantReason:  "allowed",
			wantCalls:   0,
		},
		{
			name:       "token checker error fails closed",
			userID:     f.OwnerA,
			permission: PermissionBoardUpdate,
			scope:      Scope{BoardID: f.BoardA},
			tokenID:    tokenID,
			checkerErr: errChecker,
			wantErr:    errChecker,
			wantCalls:  1,
		},
	}

	for _, tc := range tests {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			grants := make(map[fakeTokenGrantKey]bool, len(tc.grants))
			for _, grant := range tc.grants {
				grants[grant] = true
			}
			checker := &fakeTokenGrantChecker{grants: grants, err: tc.checkerErr}
			authz := NewAuthorizer(db, WithTokenGrants(checker))

			decision, err := authz.Authorize(ctx, Principal{UserID: tc.userID, TokenID: tc.tokenID}, tc.permission, tc.scope)
			if tc.wantErr != nil {
				if !errors.Is(err, tc.wantErr) {
					t.Fatalf("Authorize error = %v, want %v", err, tc.wantErr)
				}
				if !reflect.DeepEqual(decision, Decision{}) {
					t.Fatalf("decision on checker error = %+v, want zero Decision", decision)
				}
			} else {
				if err != nil {
					t.Fatalf("Authorize error: %v", err)
				}
				if decision.Allowed != tc.wantAllowed {
					t.Fatalf("allowed = %v, want %v (reason=%s)", decision.Allowed, tc.wantAllowed, decision.Reason)
				}
				if decision.Reason != tc.wantReason {
					t.Fatalf("reason = %q, want %q", decision.Reason, tc.wantReason)
				}
			}
			if checker.calls != tc.wantCalls {
				t.Fatalf("token checker calls = %d, want %d", checker.calls, tc.wantCalls)
			}
		})
	}
}

type countingPermissionGrantChecker struct {
	allowed bool
	calls   int
}

func (c *countingPermissionGrantChecker) HasGrant(
	context.Context,
	uuid.UUID,
	Permission,
	Scope,
) (bool, error) {
	c.calls++
	return c.allowed, nil
}

func TestAuthorizerTokenPrincipalDeniedPluginPermission(t *testing.T) {
	db := newTestDB(t)
	f := seedFixture(t, db)
	ctx := context.Background()
	registry := NewRegistry()
	pluginPermission := Permission("plugin.example.hello.score")
	if err := RegisterPluginPermissions(registry, "example.hello", []PermissionDefinition{{
		Permission: pluginPermission,
		Scopes:     []PermissionScope{PermissionScopeBoard},
	}}); err != nil {
		t.Fatalf("register plugin permission: %v", err)
	}
	insertPluginForTest(t, db, "example.hello", "enabled", f.Admin)
	grantChecker := &countingPermissionGrantChecker{allowed: true}
	tokenChecker := &fakeTokenGrantChecker{grants: map[fakeTokenGrantKey]bool{}}
	authz := NewAuthorizer(
		db,
		WithPermissionRegistry(registry),
		WithGrantChecker(grantChecker),
		WithTokenGrants(tokenChecker),
	)

	// A token's grant catalog is core-only, so plugin permissions are denied
	// before decidePlugin runs, even though the holder has an explicit grant and
	// the plugin is enabled.
	tokenDecision, err := authz.Authorize(
		ctx,
		Principal{UserID: f.Admin, TokenID: uuid.New()},
		pluginPermission,
		Scope{BoardID: f.BoardA},
	)
	if err != nil {
		t.Fatalf("Authorize plugin permission with token principal: %v", err)
	}
	if tokenDecision.Allowed || tokenDecision.Reason != "denied by token grants" {
		t.Fatalf("token plugin decision = %+v, want denied by token grants", tokenDecision)
	}
	if grantChecker.calls != 0 {
		t.Fatalf("decidePlugin grant checker calls = %d, want 0", grantChecker.calls)
	}
	if tokenChecker.calls != 0 {
		t.Fatalf("token grant checker calls = %d, want 0", tokenChecker.calls)
	}

	// The same permission remains allowed for a JWT principal exactly as before.
	jwtDecision, err := authz.Authorize(
		ctx,
		Principal{UserID: f.Admin},
		pluginPermission,
		Scope{BoardID: f.BoardA},
	)
	if err != nil {
		t.Fatalf("Authorize plugin permission with JWT principal: %v", err)
	}
	if !jwtDecision.Allowed || jwtDecision.Reason != "allowed" {
		t.Fatalf("JWT plugin decision = %+v, want allowed", jwtDecision)
	}
	if grantChecker.calls != 1 {
		t.Fatalf("decidePlugin grant checker calls = %d, want 1", grantChecker.calls)
	}
}

func TestAuthorizerTokenIntersectionLeavesJWTDecisionsIdentical(t *testing.T) {
	db := newTestDB(t)
	f := seedFixture(t, db)
	ctx := context.Background()
	checker := &fakeTokenGrantChecker{
		grants: map[fakeTokenGrantKey]bool{},
		err:    errors.New("checker must not be called for JWT principals"),
	}
	withTokens := NewAuthorizer(db, WithTokenGrants(checker))
	baseline := NewAuthorizer(db)

	cases := []struct {
		principal  Principal
		permission Permission
		scope      Scope
	}{
		{Principal{UserID: f.OwnerA}, PermissionBoardUpdate, Scope{BoardID: f.BoardA}},
		{Principal{UserID: f.Outsider}, PermissionBoardRead, Scope{BoardID: f.BoardA}},
		{Principal{UserID: f.Admin}, PermissionBoardCreate, Scope{}},
	}
	for _, tc := range cases {
		got, err := withTokens.Authorize(ctx, tc.principal, tc.permission, tc.scope)
		if err != nil {
			t.Fatalf("Authorize with token checker: %v", err)
		}
		want, err := baseline.Authorize(ctx, tc.principal, tc.permission, tc.scope)
		if err != nil {
			t.Fatalf("baseline Authorize: %v", err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("decision = %+v, want baseline %+v", got, want)
		}
	}
	if checker.calls != 0 {
		t.Fatalf("token checker calls = %d, want 0", checker.calls)
	}
}

func TestAuthorizerTokenIntersectionAppliesToTeamManageOwn(t *testing.T) {
	db := newTestDB(t)
	f := seedFixture(t, db)
	ctx := context.Background()

	// Make OwnerA a team captain on BoardA so the team-manage-own shortcut allows.
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO board_participants (board_id, user_id) VALUES ($1, $2)
	`, f.BoardA, f.OwnerA); err != nil {
		t.Fatalf("insert captain participation: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO teams (board_id, name, captain_user_id) VALUES ($1, 'captains', $2)
	`, f.BoardA, f.OwnerA); err != nil {
		t.Fatalf("insert team: %v", err)
	}

	tokenID := uuid.New()
	deniedChecker := &fakeTokenGrantChecker{grants: map[fakeTokenGrantKey]bool{}}
	authz := NewAuthorizer(db, WithTokenGrants(deniedChecker))
	decision, err := authz.Authorize(
		ctx,
		Principal{UserID: f.OwnerA, TokenID: tokenID},
		PermissionTeamManageOwn,
		Scope{BoardID: f.BoardA},
	)
	if err != nil {
		t.Fatalf("Authorize team.manage.own without token grant: %v", err)
	}
	if decision.Allowed || decision.Reason != "denied by token grants" {
		t.Fatalf("team.manage.own without token grant = %+v, want denied by token grants", decision)
	}

	allowedChecker := &fakeTokenGrantChecker{grants: map[fakeTokenGrantKey]bool{
		newFakeTokenGrantKey(tokenID, PermissionTeamManageOwn, &f.BoardA, nil): true,
	}}
	authz = NewAuthorizer(db, WithTokenGrants(allowedChecker))
	decision, err = authz.Authorize(
		ctx,
		Principal{UserID: f.OwnerA, TokenID: tokenID},
		PermissionTeamManageOwn,
		Scope{BoardID: f.BoardA},
	)
	if err != nil {
		t.Fatalf("Authorize team.manage.own with token grant: %v", err)
	}
	if !decision.Allowed || decision.Reason != "allowed" {
		t.Fatalf("team.manage.own with token grant = %+v, want allowed", decision)
	}

	// A token grant still cannot widen the shortcut for a non-captain.
	decision, err = NewAuthorizer(db, WithTokenGrants(allowedChecker)).Authorize(
		ctx,
		Principal{UserID: f.Outsider, TokenID: tokenID},
		PermissionTeamManageOwn,
		Scope{BoardID: f.BoardA},
	)
	if err != nil {
		t.Fatalf("Authorize non-captain team.manage.own: %v", err)
	}
	if decision.Allowed {
		t.Fatalf("non-captain team.manage.own = %+v, want denied", decision)
	}
}

func TestRoleServiceTokenIntersectionInTxGuard(t *testing.T) {
	db := newTestDB(t)
	f := seedFixture(t, db)
	ctx := context.Background()
	tokenID := uuid.New()

	// A plain JWT owner (zero TokenID) creates fixtures for UpdateExpiry/Revoke.
	jwtOwner := Principal{UserID: f.OwnerA}
	jwtAuthz := NewAuthorizer(db)
	jwtRoles := NewRoleService(db, jwtAuthz)
	existing, err := jwtRoles.Grant(ctx, jwtOwner, GrantRoleRequest{
		BoardID: f.BoardA, UserID: f.Participant, Role: RoleBoardEditor,
	})
	if err != nil {
		t.Fatalf("JWT owner grant fixture: %v", err)
	}

	// Token principal whose holder has staff.manage via the role matrix, but the
	// token lacks the matching board.staff.manage grant: every role mutation must
	// be denied by the tx guard.
	deniedChecker := &fakeTokenGrantChecker{grants: map[fakeTokenGrantKey]bool{}}
	deniedRoles := NewRoleService(db, NewAuthorizer(db, WithTokenGrants(deniedChecker)))
	tokenOwner := Principal{UserID: f.OwnerA, TokenID: tokenID}
	if _, err := deniedRoles.Grant(ctx, tokenOwner, GrantRoleRequest{
		BoardID: f.BoardA, UserID: f.Outsider, Role: RoleReviewer,
	}); !errors.Is(err, ErrForbidden) {
		t.Fatalf("Grant without token grant = %v, want ErrForbidden", err)
	}
	future := time.Now().UTC().Add(time.Hour)
	if _, err := deniedRoles.UpdateExpiry(ctx, tokenOwner, f.BoardA, existing.ID, &future); !errors.Is(err, ErrForbidden) {
		t.Fatalf("UpdateExpiry without token grant = %v, want ErrForbidden", err)
	}
	if err := deniedRoles.Revoke(ctx, tokenOwner, f.BoardA, existing.ID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("Revoke without token grant = %v, want ErrForbidden", err)
	}
	if deniedChecker.calls == 0 {
		t.Fatal("token checker was not called in the role-mutation tx guard")
	}

	// Positive twin: the holder decision plus a matching token grant allows all
	// three role mutations.
	allowedChecker := &fakeTokenGrantChecker{grants: map[fakeTokenGrantKey]bool{
		newFakeTokenGrantKey(tokenID, PermissionBoardStaffManage, &f.BoardA, nil): true,
	}}
	allowedRoles := NewRoleService(db, NewAuthorizer(db, WithTokenGrants(allowedChecker)))
	created, err := allowedRoles.Grant(ctx, tokenOwner, GrantRoleRequest{
		BoardID: f.BoardA, UserID: f.Outsider, Role: RoleReviewer,
	})
	if err != nil {
		t.Fatalf("Grant with token grant: %v", err)
	}
	if _, err := allowedRoles.UpdateExpiry(ctx, tokenOwner, f.BoardA, created.ID, &future); err != nil {
		t.Fatalf("UpdateExpiry with token grant: %v", err)
	}
	if err := allowedRoles.Revoke(ctx, tokenOwner, f.BoardA, created.ID); err != nil {
		t.Fatalf("Revoke with token grant: %v", err)
	}
	if allowedChecker.calls == 0 {
		t.Fatal("token checker was not called in the positive tx-guard path")
	}
}
