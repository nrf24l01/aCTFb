package authorization

import (
	"context"
	"errors"
	"reflect"
	"testing"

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
