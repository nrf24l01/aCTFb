package instances

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// stageFixtureIDs carries the seeded participants for the stage tests.
type stageFixtureIDs struct {
	Admin            authorization.Principal
	Participant      authorization.Principal
	OtherParticipant authorization.Principal
	BoardID          uuid.UUID
	ModuleID         uuid.UUID
	InstanceID       uuid.UUID
}

// newStageTestService builds a minimal service over the test database.
func newStageTestService(t *testing.T, db *postgres.DB) *Service {
	t.Helper()
	authz := newStageAuthorizer()
	service, err := NewService(db, authz, nil, nil, 1, WithOptions(Options{DefaultTTL: time.Hour, MaxTTL: 24 * time.Hour}))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	return service
}

// seedPentestFixture seeds a board, PENTEST module, participants and one live
// lab instance per subject.
func seedPentestFixture(t *testing.T, db *postgres.DB) stageFixtureIDs {
	t.Helper()
	ctx := context.Background()
	adminID := uuid.New()
	participantID := uuid.New()
	otherID := uuid.New()
	exec := func(query string, args ...any) {
		if _, err := db.Pool.Exec(ctx, query, args...); err != nil {
			t.Fatalf("seed %s: %v", query[:40], err)
		}
	}
	exec(`INSERT INTO users (id, username, email, password, roles) VALUES ($1,$2,$3,'x',ARRAY['admin']::text[])`,
		adminID, "stage-admin", "stage-admin@example.test")
	exec(`INSERT INTO users (id, username, email, password, roles) VALUES ($1,$2,$3,'x',ARRAY['user']::text[])`,
		participantID, "stage-user", "stage-user@example.test")
	exec(`INSERT INTO users (id, username, email, password, roles) VALUES ($1,$2,$3,'x',ARRAY['user']::text[])`,
		otherID, "stage-other", "stage-other@example.test")

	boardID, moduleID := uuid.New(), uuid.New()
	exec(`INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
	      VALUES ($1,'stage-board','Stage Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE',$2,$3,$4)`,
		boardID, time.Now().Add(-time.Hour), time.Now().Add(24*time.Hour), adminID)
	exec(`INSERT INTO board_participants (board_id, user_id) VALUES ($1,$2)`, boardID, participantID)
	exec(`INSERT INTO board_participants (board_id, user_id) VALUES ($1,$2)`, boardID, otherID)
	exec(`INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
	      VALUES ($1,$2,'Pentest','PENTEST',ARRAY['PENTEST_REPORT']::text[],$3)`,
		moduleID, boardID, adminID)
	exec(`INSERT INTO pentest_configs (module_id, created_by) VALUES ($1,$2)`, moduleID, adminID)

	// One live lab instance per subject (PENTEST scope), registered in the
	// pentest_environments binding table like a real Start does.
	instanceID := uuid.New()
	subject := participantID
	exec(`INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key, expires_at)
	      VALUES ($1,$2,$3,'PENTEST',$4,'USER',$5,'RUNNING',$6, NOW() + INTERVAL '8 hours')`,
		instanceID, boardID, moduleID, moduleID, subject, "stage-instance-"+instanceID.String()[:12])
	exec(`INSERT INTO pentest_environments (module_id, subject_type, subject_id, instance_id, status, expires_at)
	      VALUES ($1,'USER',$2,$3,'RUNNING', NOW() + INTERVAL '8 hours')`,
		moduleID, subject, instanceID)

	return stageFixtureIDs{
		Admin:            authorization.Principal{UserID: adminID},
		Participant:      authorization.Principal{UserID: participantID},
		OtherParticipant: authorization.Principal{UserID: otherID},
		BoardID:          boardID,
		ModuleID:         moduleID,
		InstanceID:       instanceID,
	}
}

// newStageAuthorizer allows module admins and board participants (a test
// double: the real authorizer runs against live grants).
func newStageAuthorizer() authorization.Authorizer {
	return &permissiveStageAuthorizer{}
}

type permissiveStageAuthorizer struct{}

func (a *permissiveStageAuthorizer) Authorize(ctx context.Context, principal authorization.Principal, permission authorization.Permission, scope authorization.Scope) (authorization.Decision, error) {
	return authorization.Decision{Allowed: true}, nil
}

func (a *permissiveStageAuthorizer) Permissions(ctx context.Context, principal authorization.Principal, boardID uuid.UUID) (authorization.BoardPermissions, error) {
	return authorization.BoardPermissions{BoardID: boardID}, nil
}

func asInstanceError(err error, dst **Error) bool {
	var target *Error
	if !errors.As(err, &target) {
		return false
	}
	*dst = target
	return true
}

var _ = pgconn.PgError{}
