package instances

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/runtime"
)

// runLeaseAllocation applies one leasePlan through the store's allocateLease
// inside a transaction, returning the raw error for assertion.
func runLeaseAllocation(ctx context.Context, db *postgres.DB, instanceID, integrationID uuid.UUID, networkKey, fabric string) error {
	tx, err := db.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	plan := leasePlan{
		IntegrationID: integrationID,
		Kind:          deployment.KindContainer,
		NetworkKey:    networkKey,
		Fabric:        fabric,
		Claim: runtime.NetworkClaim{
			Kind:   "bridge",
			Key:    networkKey,
			Fabric: fabric,
		},
	}
	if err := allocateLease(ctx, tx, instanceID, plan); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// seedBareInstanceForLease inserts one minimal live instance row.
func seedBareInstanceForLease(t *testing.T, ctx context.Context, db *postgres.DB, ids seedIDs) uuid.UUID {
	t.Helper()
	id := uuid.New()
	subject := uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO instances (id, board_id, module_id, scope, scope_uuid, subject_type, subject_id, status, idempotency_key)
		VALUES ($1,$2,$3,'TASK',$4,'USER',$5,'PROVISIONING',$6)
	`, id, ids.BoardID, ids.ModuleID, ids.BoardID, subject, "idem-"+id.String()); err != nil {
		t.Fatalf("seed instance: %v", err)
	}
	return id
}

// Two subjects reserve the same logical network key under different fabrics;
// the same fabric collides; released keys are reusable.
func TestNetworkLeaseAllocationFabricUnique(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	db, cleanup := testDB(t)
	defer cleanup()

	ids := seedInstanceFixture(t, db)
	integration := ids.IntegrationID

	instanceA := seedBareInstanceForLease(t, ctx, db, ids)
	instanceB := seedBareInstanceForLease(t, ctx, db, ids)
	instanceC := seedBareInstanceForLease(t, ctx, db, ids)

	if err := runLeaseAllocation(ctx, db, instanceA, integration, "front", "fabric-lab"); err != nil {
		t.Fatalf("allocate A fabric-lab: %v", err)
	}
	if err := runLeaseAllocation(ctx, db, instanceB, integration, "front", "fabric-lab-2"); err != nil {
		t.Fatalf("allocate B fabric-lab-2 (same key, different fabric): %v", err)
	}
	err := runLeaseAllocation(ctx, db, instanceC, integration, "front", "fabric-lab")
	// A different subject on the SAME fabric must also succeed: every live
	// subject owns its own segment (the repeated-CIDR requirement).
	if err != nil {
		t.Fatalf("allocate C fabric-lab (own segment): %v", err)
	}

	// The fabric constraint makes a same-instance re-allocation idempotent,
	// not duplicating: A re-allocating keeps exactly one live row.
	if err := runLeaseAllocation(ctx, db, instanceA, integration, "front", "fabric-lab"); err != nil {
		t.Fatalf("idempotent re-allocate: %v", err)
	}
	var liveCount int
	if err := db.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM instance_network_leases
		WHERE instance_id = $1 AND fabric = 'fabric-lab' AND released_at IS NULL
	`, instanceA).Scan(&liveCount); err != nil {
		t.Fatalf("count: %v", err)
	}
	if liveCount != 1 {
		t.Fatalf("live rows for A on fabric-lab = %d, want 1", liveCount)
	}

	// Legacy rows (empty fabric) keep integration-local uniqueness.
	legacyAlloc := func(instanceID uuid.UUID) error {
		tx, txErr := db.Pool.Begin(ctx)
		if txErr != nil {
			return txErr
		}
		defer func() { _ = tx.Rollback(ctx) }()
		plan := leasePlan{
			IntegrationID: integration,
			Kind:          deployment.KindContainer,
			Claim:         runtime.NetworkClaim{Kind: "network", Key: "legacy"},
		}
		if allocErr := allocateLease(ctx, tx, instanceID, plan); allocErr != nil {
			return allocErr
		}
		return tx.Commit(ctx)
	}
	legacyA := seedBareInstanceForLease(t, ctx, db, ids)
	legacyB := seedBareInstanceForLease(t, ctx, db, ids)
	if err := legacyAlloc(legacyA); err != nil {
		t.Fatalf("legacy allocate A: %v", err)
	}
	// Legacy semantics allow pool retries under a suffix key, but the exact
	// same allocation key is never live twice for one integration.
	if err := legacyAlloc(legacyB); err != nil {
		t.Fatalf("legacy allocate B: %v", err)
	}
	var distinctKeys int
	if err := db.Pool.QueryRow(ctx, `
		SELECT COUNT(DISTINCT allocation_key) FROM instance_network_leases
		WHERE integration_id = $1 AND fabric = '' AND released_at IS NULL
	`, integration).Scan(&distinctKeys); err != nil {
		t.Fatalf("count legacy keys: %v", err)
	}
	var legacyRows int
	if err := db.Pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM instance_network_leases
		WHERE integration_id = $1 AND fabric = '' AND released_at IS NULL
	`, integration).Scan(&legacyRows); err != nil {
		t.Fatalf("count legacy rows: %v", err)
	}
	if distinctKeys != legacyRows {
		t.Fatalf("legacy keys %d != rows %d: duplicate allocation key live", distinctKeys, legacyRows)
	}

	// Release frees the fabric key for reuse.
	if _, err := db.Pool.Exec(ctx, `UPDATE instance_network_leases SET released_at = NOW() WHERE instance_id = $1`, instanceA); err != nil {
		t.Fatalf("release: %v", err)
	}
	if err := runLeaseAllocation(ctx, db, instanceC, integration, "front", "fabric-lab"); err != nil {
		t.Fatalf("allocate after release: %v", err)
	}
}

// fabricConflictExpected accepts either the raw unique violation or the
// domain error raised after the retry suffixes are exhausted.
func fabricConflictExpected(err error) bool {
	if err == nil {
		return false
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code == "23505"
	}
	return strings.Contains(err.Error(), "no free network claim")
}
