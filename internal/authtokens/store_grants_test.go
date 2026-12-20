package authtokens

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestTokenStoreHasTokenGrantScopes(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	board1 := uuid.New()
	board2 := uuid.New()
	module1 := uuid.New()
	module2 := uuid.New()

	boardToken := testToken(user, admin, "board-scoped", []TokenGrant{
		{Permission: "board.read", BoardID: &board1},
	})
	if err := store.Create(ctx, boardToken); err != nil {
		t.Fatalf("create board-scoped token: %v", err)
	}

	globalToken := testToken(user, admin, "global", []TokenGrant{
		{Permission: "board.create"},
	})
	if err := store.Create(ctx, globalToken); err != nil {
		t.Fatalf("create global token: %v", err)
	}

	moduleToken := testToken(user, admin, "module-scoped", []TokenGrant{
		{Permission: "module.tasks.manage", BoardID: &board1, ModuleID: &module1},
	})
	if err := store.Create(ctx, moduleToken); err != nil {
		t.Fatalf("create module-scoped token: %v", err)
	}

	boardCases := []struct {
		name     string
		tokenID  uuid.UUID
		perm     string
		boardID  *uuid.UUID
		moduleID *uuid.UUID
		want     bool
	}{
		{name: "board grant global request", tokenID: boardToken.ID, perm: "board.read", boardID: nil, moduleID: nil, want: false},
		{name: "board grant board request", tokenID: boardToken.ID, perm: "board.read", boardID: &board1, moduleID: nil, want: true},
		{name: "board grant module request within board", tokenID: boardToken.ID, perm: "board.read", boardID: &board1, moduleID: &module1, want: true},
		{name: "board grant module request other board", tokenID: boardToken.ID, perm: "board.read", boardID: &board2, moduleID: &module1, want: false},
		{name: "board grant wrong permission", tokenID: boardToken.ID, perm: "board.update", boardID: &board1, moduleID: nil, want: false},
		{name: "global grant global request", tokenID: globalToken.ID, perm: "board.create", boardID: nil, moduleID: nil, want: true},
		{name: "global grant board request", tokenID: globalToken.ID, perm: "board.create", boardID: &board1, moduleID: nil, want: false},
		{name: "module grant exact module", tokenID: moduleToken.ID, perm: "module.tasks.manage", boardID: &board1, moduleID: &module1, want: true},
		{name: "module grant other module", tokenID: moduleToken.ID, perm: "module.tasks.manage", boardID: &board1, moduleID: &module2, want: false},
		{name: "module grant board request", tokenID: moduleToken.ID, perm: "module.tasks.manage", boardID: &board1, moduleID: nil, want: false},
		{name: "module grant global request", tokenID: moduleToken.ID, perm: "module.tasks.manage", boardID: nil, moduleID: nil, want: false},
	}

	for _, tc := range boardCases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := store.HasTokenGrant(ctx, tc.tokenID, tc.perm, tc.boardID, tc.moduleID)
			if err != nil {
				t.Fatalf("HasTokenGrant: %v", err)
			}
			if got != tc.want {
				t.Fatalf("HasTokenGrant = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestTokenStoreHasTokenGrantRejectsNotLive(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	revoked := testToken(user, admin, "revoked", []TokenGrant{{Permission: "board.create"}})
	if err := store.Create(ctx, revoked); err != nil {
		t.Fatalf("create revoked token: %v", err)
	}
	if err := store.Revoke(ctx, revoked.ID); err != nil {
		t.Fatalf("revoke token: %v", err)
	}

	expiredAt := time.Now().UTC().Add(-time.Minute)
	expired := testToken(user, admin, "expired", []TokenGrant{{Permission: "board.create"}})
	expired.ExpiresAt = &expiredAt
	if err := store.Create(ctx, expired); err != nil {
		t.Fatalf("create expired token: %v", err)
	}

	future := time.Now().UTC().Add(time.Hour)
	live := testToken(user, admin, "live", []TokenGrant{{Permission: "board.create"}})
	live.ExpiresAt = &future
	if err := store.Create(ctx, live); err != nil {
		t.Fatalf("create live token: %v", err)
	}

	board1 := uuid.New()
	for name, tokenID := range map[string]uuid.UUID{
		"revoked": revoked.ID,
		"expired": expired.ID,
		"unknown": uuid.New(),
	} {
		t.Run(name, func(t *testing.T) {
			got, err := store.HasTokenGrant(ctx, tokenID, "board.create", nil, nil)
			if err != nil {
				t.Fatalf("HasTokenGrant: %v", err)
			}
			if got {
				t.Fatal("HasTokenGrant = true for non-live token, want false")
			}
			got, err = store.HasTokenGrant(ctx, tokenID, "board.create", &board1, nil)
			if err != nil {
				t.Fatalf("HasTokenGrant board: %v", err)
			}
			if got {
				t.Fatal("HasTokenGrant board = true for non-live token, want false")
			}
		})
	}

	got, err := store.HasTokenGrant(ctx, live.ID, "board.create", nil, nil)
	if err != nil {
		t.Fatalf("HasTokenGrant live: %v", err)
	}
	if !got {
		t.Fatal("HasTokenGrant = false for live token, want true")
	}
}

func TestTokenStoreTouchLastUsed(t *testing.T) {
	db := newTestDB(t)
	admin := insertUser(t, db, "admin")
	user := insertUser(t, db, "holder")
	store := NewTokenStore(db)
	ctx := context.Background()

	token := testToken(user, admin, "touchable", []TokenGrant{{Permission: "board.create"}})
	if err := store.Create(ctx, token); err != nil {
		t.Fatalf("create token: %v", err)
	}

	before := time.Now().UTC().Add(-time.Minute)
	if err := store.TouchLastUsed(ctx, token.ID); err != nil {
		t.Fatalf("touch last used: %v", err)
	}
	listed, err := store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list tokens: %v", err)
	}
	if len(listed) != 1 || listed[0].LastUsedAt == nil {
		t.Fatalf("last_used_at not set: %+v", listed)
	}
	first := *listed[0].LastUsedAt
	if first.Before(before) {
		t.Fatalf("last_used_at = %s, want >= %s", first, before)
	}

	time.Sleep(20 * time.Millisecond)
	if err := store.TouchLastUsed(ctx, token.ID); err != nil {
		t.Fatalf("second touch last used: %v", err)
	}
	listed, err = store.ListForUser(ctx, user)
	if err != nil {
		t.Fatalf("list tokens after second touch: %v", err)
	}
	if listed[0].LastUsedAt == nil || !listed[0].LastUsedAt.After(first) {
		t.Fatalf("last_used_at did not advance: first=%s second=%v", first, listed[0].LastUsedAt)
	}

	// TouchLastUsed is unconditional: an unknown id is a no-op.
	if err := store.TouchLastUsed(ctx, uuid.New()); err != nil {
		t.Fatalf("touch unknown token = %v, want nil", err)
	}
}

func TestTokenStoreGrantMethodsNilDatabase(t *testing.T) {
	ctx := context.Background()
	var nilStore *TokenStore
	store := NewTokenStore(nil)
	tokenID := uuid.New()
	for name, call := range map[string]func() error{
		"has grant": func() error {
			_, err := store.HasTokenGrant(ctx, tokenID, "board.create", nil, nil)
			return err
		},
		"touch last used": func() error {
			return store.TouchLastUsed(ctx, tokenID)
		},
		"nil receiver has grant": func() error {
			_, err := nilStore.HasTokenGrant(ctx, tokenID, "board.create", nil, nil)
			return err
		},
		"nil receiver touch": func() error {
			return nilStore.TouchLastUsed(ctx, tokenID)
		},
	} {
		if err := call(); !errors.Is(err, ErrNoDatabase) {
			t.Fatalf("%s with nil database = %v, want ErrNoDatabase", name, err)
		}
	}
}
