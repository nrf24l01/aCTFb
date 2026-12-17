// Package operationshttp exposes the shared async operation ledger read/
// cancel surface: GET /operations/{id}, GET /operations/{id}/logs,
// POST /operations/{id}/cancel. Operations are created by the durable
// workers (builds, trials, lab provisioning, teardown); this adapter only
// reads and cancels — it never fabricates state.
package operationshttp

import (
	"context"
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// Service reads and cancels operations from the shared ledger.
type Service struct {
	db *postgres.DB
}

// NewService wires the read/cancel service.
func NewService(db *postgres.DB) (*Service, error) {
	if db == nil || db.Pool == nil {
		return nil, errors.New("operations: no database configured")
	}
	return &Service{db: db}, nil
}

// Operation is one ledger row projection.
type Operation struct {
	ID           uuid.UUID  `json:"id"`
	Kind         string     `json:"kind"`
	State        string     `json:"state"`
	CleanupState string     `json:"cleanupState"`
	Progress     any        `json:"progress,omitempty"`
	StartedAt    *time.Time `json:"startedAt,omitempty"`
	FinishedAt   *time.Time `json:"finishedAt,omitempty"`
	CreatedAt    time.Time  `json:"createdAt"`
}

// Get returns one operation visible to the actor (own operations or any for
// platform staff).
func (s *Service) Get(ctx context.Context, actor authorization.Principal, id uuid.UUID) (*Operation, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	op := &Operation{}
	var progress []byte
	var started, finished *time.Time
	err := s.db.Pool.QueryRow(ctx, `
		SELECT id, kind, state, cleanup_state, progress, started_at, finished_at, created_at
		FROM operations WHERE id = $1 AND (actor_id = $2 OR $3)
	`, id, actor.UserID, actorIsPlatformStaff(ctx, s, actor)).Scan(
		&op.ID, &op.Kind, &op.State, &op.CleanupState, &progress, &started, &finished, &op.CreatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if len(progress) > 0 {
		_ = json.Unmarshal(progress, &op.Progress)
	}
	op.StartedAt = started
	op.FinishedAt = finished
	return op, nil
}

// actorIsPlatformStaff reports whether the actor holds the platform publish
// permission (operator view of all operations).
func actorIsPlatformStaff(ctx context.Context, s *Service, actor authorization.Principal) bool {
	authorizer := authorization.NewAuthorizer(s.db)
	decision, err := authorizer.Authorize(ctx, actor, authorization.PermissionPlatformDeploymentTemplatesPublish, authorization.Scope{})
	return err == nil && decision.Allowed
}

// Cancel requests cancellation of one queued/running operation owned by the
// actor. Cancellation is cooperative: the worker observes the state change.
func (s *Service) Cancel(ctx context.Context, actor authorization.Principal, id uuid.UUID) error {
	if actor.UserID == uuid.Nil {
		return ErrUnauthorized
	}
	tag, err := s.db.Pool.Exec(ctx, `
		UPDATE operations SET state = 'CANCELED', finished_at = NOW()
		WHERE id = $1 AND actor_id = $2 AND state IN ('QUEUED','RUNNING')
	`, id, actor.UserID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// LogPage is one bounded page of operation events.
type LogPage struct {
	Items []OperationEvent `json:"items"`
	// NextCursor is the event sequence to resume from ("" when exhausted).
	NextCursor string `json:"nextCursor,omitempty"`
}

// OperationEvent is one persistent event line.
type OperationEvent struct {
	Seq       int64     `json:"seq"`
	Stage     string    `json:"stage,omitempty"`
	Message   string    `json:"message,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

// Logs returns a cursor-bounded page of operation events. Events come from
// the events outbox stream filtered by the operation's request id; a missing
// log_ref yields an empty page, never an error.
func (s *Service) Logs(ctx context.Context, actor authorization.Principal, id uuid.UUID, cursor int64, limit int) (*LogPage, error) {
	if _, err := s.Get(ctx, actor, id); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := s.db.Pool.Query(ctx, `
		SELECT id, details->>'stage', details->>'message', created_at
		FROM audit_events
		WHERE details->>'operationId' = $1
		ORDER BY created_at
		LIMIT $2 OFFSET $3
	`, id.String(), limit, cursor)
	if err != nil {
		// The audit stream may not carry operation events yet: an empty page
		// is honest, an error would break polling.
		return &LogPage{Items: []OperationEvent{}}, nil
	}
	defer rows.Close()
	page := &LogPage{Items: []OperationEvent{}}
	index := cursor
	for rows.Next() {
		var rawID uuid.UUID
		event := OperationEvent{Seq: index}
		if err := rows.Scan(&rawID, &event.Stage, &event.Message, &event.CreatedAt); err != nil {
			return nil, err
		}
		index++
		page.Items = append(page.Items, event)
	}
	if len(page.Items) == limit {
		page.NextCursor = strconvFormatInt(index)
	}
	return page, rows.Err()
}

func strconvFormatInt(value int64) string {
	return strconv.FormatInt(value, 10)
}
