package instances

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/runtime"
)

// inventoryFixture is the minimal real-PostgreSQL world the global instance
// inventory must distinguish: two boards with one live instance each, and the
// exact actors that hold (or do not hold) administrative instance access.
type inventoryFixture struct {
	service     *Service
	boardA      uuid.UUID
	moduleA     uuid.UUID
	boardB      uuid.UUID
	moduleB     uuid.UUID
	instanceA   uuid.UUID
	instanceB   uuid.UUID
	adminID     uuid.UUID
	boardOwnerA uuid.UUID
	moduleStaff uuid.UUID
	participant uuid.UUID
}

func seedInventoryFixture(t *testing.T, db *postgres.DB) inventoryFixture {
	t.Helper()
	ctx := context.Background()
	ids := seedInstanceFixture(t, db)
	fixture := inventoryFixture{
		boardA: ids.BoardID, moduleA: ids.ModuleID,
		adminID:     seedUser(t, db, []string{"admin"}),
		boardOwnerA: seedUser(t, db, []string{"user"}),
		moduleStaff: seedUser(t, db, []string{"user"}),
		participant: seedUser(t, db, []string{"user"}),
	}
	fixture.boardB, fixture.moduleB = seedInventoryBoard(t, db, fixture.adminID)

	exec := func(query string, args ...any) {
		if _, err := db.Pool.Exec(ctx, query, args...); err != nil {
			t.Fatalf("seed %q: %v", query, err)
		}
	}
	exec(`INSERT INTO board_role_bindings (board_id, user_id, role, granted_by)
	      VALUES ($1,$2,'board_owner',$3)`, fixture.boardA, fixture.boardOwnerA, fixture.adminID)
	// A module-scoped editor is a real module staff actor, but module-scoped
	// bindings never carry board-wide or global instance administration.
	exec(`INSERT INTO board_role_bindings (board_id, module_id, user_id, role, granted_by)
	      VALUES ($1,$2,$3,'board_editor',$4)`, fixture.boardA, fixture.moduleA, fixture.moduleStaff, fixture.adminID)
	exec(`INSERT INTO board_participants (board_id, user_id) VALUES ($1,$2)`, fixture.boardA, fixture.participant)

	fixture.instanceA = seedLiveInstance(t, db, fixture.boardA, fixture.moduleA, fixture.participant, "inventory-a-0001")
	fixture.instanceB = seedLiveInstance(t, db, fixture.boardB, fixture.moduleB, fixture.participant, "inventory-b-0001")

	registry, err := runtime.NewRegistry(&fakeDriver{})
	if err != nil {
		t.Fatal(err)
	}
	service, err := NewService(db, authorization.NewAuthorizer(db), registry, testSealer(t), 1,
		WithPublisher(&fakePublisher{}))
	if err != nil {
		t.Fatal(err)
	}
	fixture.service = service
	return fixture
}

func seedInventoryBoard(t *testing.T, db *postgres.DB, createdBy uuid.UUID) (uuid.UUID, uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,$2,'Board B','INDIVIDUAL','OPEN','PUBLIC','ACTIVE',NOW()-INTERVAL '1 hour',NOW()+INTERVAL '1 day',$3)
	`, boardID, "b-"+boardID.String()[:8], createdBy); err != nil {
		t.Fatalf("seed board B: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks B','TASKS',ARRAY['FLAG']::text[],$3)
	`, moduleID, boardID, createdBy); err != nil {
		t.Fatalf("seed module B: %v", err)
	}
	return boardID, moduleID
}

func seedLiveInstance(t *testing.T, db *postgres.DB, boardID, moduleID, subjectID uuid.UUID, key string) uuid.UUID {
	t.Helper()
	id := uuid.New()
	if _, err := db.Pool.Exec(context.Background(), `
		INSERT INTO instances
			(id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
		VALUES ($1,$2,$3,'TASK',$4,'USER',$5,'RUNNING',$6,NOW()+INTERVAL '1 hour')
	`, id, boardID, moduleID, uuid.New(), subjectID, key); err != nil {
		t.Fatalf("seed live instance: %v", err)
	}
	return id
}

func requireInstanceCode(t *testing.T, err error, code Code, status int) *Error {
	t.Helper()
	if err == nil {
		t.Fatalf("expected %s error, got nil", code)
	}
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		t.Fatalf("expected *instances.Error %s, got %T: %v", code, err, err)
	}
	if apiErr.Code != code || apiErr.Status != status {
		t.Fatalf("error = %s/%d, want %s/%d (%s)", apiErr.Code, apiErr.Status, code, status, apiErr.Message)
	}
	return apiErr
}

func requireInventoryPage(t *testing.T, items []Instance, total int64, want ...uuid.UUID) {
	t.Helper()
	if total != int64(len(want)) {
		t.Fatalf("total = %d, want %d", total, len(want))
	}
	if len(items) != len(want) {
		t.Fatalf("items = %d, want %d", len(items), len(want))
	}
	got := map[uuid.UUID]struct{}{}
	for _, item := range items {
		got[item.UUID] = struct{}{}
	}
	for _, id := range want {
		if _, ok := got[id]; !ok {
			t.Fatalf("instance %s missing from inventory page", id)
		}
	}
}

// TestAdminListGlobalInventoryAuthorizationRealPostgres is the regression for
// GET /api/v2/admin/instances without boardUuid/moduleUuid: the unfiltered
// platform-wide inventory used to be authorized with module.instances.admin at
// an empty scope, which the authorizer rejects as ErrInvalidScope and the
// endpoint surfaced as 500 INTERNAL_ERROR. The global inventory is now gated by
// the existing global administrative permission, checked live against
// PostgreSQL, while filtered board/module listings keep the scoped
// module.instances.admin lane.
func TestAdminListGlobalInventoryAuthorizationRealPostgres(t *testing.T) {
	db, cleanup := testDB(t)
	defer cleanup()
	fixture := seedInventoryFixture(t, db)
	ctx := context.Background()
	admin := authorization.Principal{UserID: fixture.adminID}

	t.Run("global admin sees every instance unfiltered", func(t *testing.T) {
		items, total, err := fixture.service.AdminList(ctx, admin, nil, nil, 20, 0)
		if err != nil {
			t.Fatalf("unfiltered admin inventory: %v", err)
		}
		requireInventoryPage(t, items, total, fixture.instanceA, fixture.instanceB)
	})

	t.Run("global admin board filters stay exact", func(t *testing.T) {
		items, total, err := fixture.service.AdminList(ctx, admin, &fixture.boardA, nil, 20, 0)
		if err != nil {
			t.Fatalf("board A inventory: %v", err)
		}
		requireInventoryPage(t, items, total, fixture.instanceA)
		items, total, err = fixture.service.AdminList(ctx, admin, &fixture.boardB, nil, 20, 0)
		if err != nil {
			t.Fatalf("board B inventory: %v", err)
		}
		requireInventoryPage(t, items, total, fixture.instanceB)
	})

	t.Run("board owner cannot read the global inventory", func(t *testing.T) {
		owner := authorization.Principal{UserID: fixture.boardOwnerA}
		_, _, err := fixture.service.AdminList(ctx, owner, nil, nil, 20, 0)
		// A denial, never an internal error and never instance data.
		apiErr := requireInstanceCode(t, err, CodeForbidden, 403)
		if apiErr.Message != "access denied" {
			t.Fatalf("denial message leaked detail: %q", apiErr.Message)
		}
	})

	t.Run("board owner keeps exact board-scope access", func(t *testing.T) {
		owner := authorization.Principal{UserID: fixture.boardOwnerA}
		items, total, err := fixture.service.AdminList(ctx, owner, &fixture.boardA, nil, 20, 0)
		if err != nil {
			t.Fatalf("own board inventory: %v", err)
		}
		requireInventoryPage(t, items, total, fixture.instanceA)

		// A board-wide owner also satisfies the module-scoped check.
		items, total, err = fixture.service.AdminList(ctx, owner, &fixture.boardA, &fixture.moduleA, 20, 0)
		if err != nil {
			t.Fatalf("own module inventory: %v", err)
		}
		requireInventoryPage(t, items, total, fixture.instanceA)

		_, _, err = fixture.service.AdminList(ctx, owner, &fixture.boardB, nil, 20, 0)
		requireInstanceCode(t, err, CodeForbidden, 403)
	})

	t.Run("module staff stays module scoped and never global", func(t *testing.T) {
		staff := authorization.Principal{UserID: fixture.moduleStaff}
		_, _, err := fixture.service.AdminList(ctx, staff, &fixture.boardA, &fixture.moduleA, 20, 0)
		requireInstanceCode(t, err, CodeForbidden, 403)
		_, _, err = fixture.service.AdminList(ctx, staff, &fixture.boardA, nil, 20, 0)
		requireInstanceCode(t, err, CodeForbidden, 403)
		_, _, err = fixture.service.AdminList(ctx, staff, nil, nil, 20, 0)
		requireInstanceCode(t, err, CodeForbidden, 403)
	})

	t.Run("ordinary participant is denied", func(t *testing.T) {
		participant := authorization.Principal{UserID: fixture.participant}
		_, _, err := fixture.service.AdminList(ctx, participant, nil, nil, 20, 0)
		requireInstanceCode(t, err, CodeForbidden, 403)
		_, _, err = fixture.service.AdminList(ctx, participant, &fixture.boardA, nil, 20, 0)
		requireInstanceCode(t, err, CodeForbidden, 403)
	})

	t.Run("anonymous is unauthenticated", func(t *testing.T) {
		_, _, err := fixture.service.AdminList(ctx, authorization.Principal{}, nil, nil, 20, 0)
		requireInstanceCode(t, err, CodeUnauthorized, 401)
	})

	t.Run("module filter without board is a validation error", func(t *testing.T) {
		// Rejected before authorization, so even an actor with no access gets
		// the same validation answer instead of a 403/500.
		for _, actorID := range []uuid.UUID{fixture.adminID, fixture.participant} {
			_, _, err := fixture.service.AdminList(ctx, authorization.Principal{UserID: actorID}, nil, &fixture.moduleA, 20, 0)
			apiErr := requireInstanceCode(t, err, CodeValidationFailed, 422)
			if apiErr.Field != "moduleUuid" {
				t.Fatalf("validation field = %q, want moduleUuid", apiErr.Field)
			}
		}
	})

	t.Run("global inventory authorization is live, not token state", func(t *testing.T) {
		if _, _, err := fixture.service.AdminList(ctx, admin, nil, nil, 20, 0); err != nil {
			t.Fatalf("baseline admin inventory: %v", err)
		}
		if _, err := db.Pool.Exec(ctx, `UPDATE users SET roles=ARRAY['user']::text[] WHERE id=$1`, fixture.adminID); err != nil {
			t.Fatal(err)
		}
		_, _, err := fixture.service.AdminList(ctx, admin, nil, nil, 20, 0)
		requireInstanceCode(t, err, CodeForbidden, 403)
	})
}
