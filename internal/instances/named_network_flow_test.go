package instances

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	"github.com/nrf24l01/actfb/internal/runtime"
)

// namedNetworkManifest is a single CONTAINER node attached to two named
// networks (the mixed-lab shape from the spec, container half).
func namedNetworkManifest() string {
	return fmt.Sprintf(`{"apiVersion":"actfb.dev/v1alpha1","kind":"DeploymentTemplate",
		"metadata":{"name":"named","slug":"named","description":""},
		"networks":{"front":{"ipv4":"10.10.1.0/24","dhcp":false,"internet":false},"data":{"ipv4":"10.10.2.0/24","dhcp":false,"internet":false}},
		"nodes":[{"key":"portal","name":"portal","kind":"CONTAINER",
			"source":{"type":"OCI_IMAGE","ref":"nginx@sha256:713fc2ebfd92e8217db451477182ee91944b123d2b1ee9fd5a8c6e91ca6c3a11"},
			"resources":{"cpuMillicores":200,"memoryMiB":64,"diskMiB":64},
			"networks":{"front":{"ipv4":"10.10.1.10"},"data":{"ipv4":"10.10.2.10"}},
			"endpoints":[{"key":"web","protocol":"http","targetPort":8080,"exposure":"PUBLIC"}]}]}`)
}

// seedNamedNetworkFixture replicates the lifecycle fixture with a
// named-network manifest and a fabric-carrying integration.
func seedNamedNetworkFixture(t *testing.T, db *postgres.DB, fabric string) seedIDs {
	t.Helper()
	ctx := context.Background()
	ids := seedInstanceFixture(t, db)

	// A fresh immutable version carrying the named-network manifest.
	versionID := uuid.New()
	manifest := namedNetworkManifest()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO deployment_template_versions (id, template_id, version, digest, manifest, files, published_by)
		VALUES ($1,$2,2,'digest-2',$3,'[]',$4)
	`, versionID, ids.TemplateID, []byte(manifest), ids.UserID); err != nil {
		t.Fatalf("seed version 2: %v", err)
	}

	// Rebind the existing binding (one per scope) to the new version.
	bindingID := ids.BindingID
	if _, err := db.Pool.Exec(ctx, `UPDATE deployment_bindings SET template_version_id = $2 WHERE id = $1`, bindingID, versionID); err != nil {
		t.Fatalf("rebind: %v", err)
	}
	var allowlistID uuid.UUID
	if err := db.Pool.QueryRow(ctx, `INSERT INTO deployment_template_allowlist (template_version_id, board_id, module_id, approved_by)
	      VALUES ($1,$2,$3,$4) RETURNING id`, versionID, ids.BoardID, ids.ModuleID, ids.UserID).Scan(&allowlistID); err != nil {
		t.Fatalf("seed allowlist: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `INSERT INTO deployment_template_allowlist_targets (allowlist_id, kind, integration_id) VALUES ($1,'CONTAINER',$2)`,
		allowlistID, ids.IntegrationID); err != nil {
		t.Fatalf("seed allowlist targets: %v", err)
	}

	// The integration's operator network pool carries (or omits) the fabric.
	settings := map[string]any{"network": map[string]any{"kind": "network", "fabric": fabric}}
	raw, _ := json.Marshal(settings)
	if _, err := db.Pool.Exec(ctx, `UPDATE integrations SET settings = $2 WHERE id = $1`, ids.IntegrationID, raw); err != nil {
		t.Fatalf("set integration fabric: %v", err)
	}

	ids.VersionID = versionID
	ids.BindingID = bindingID
	return ids
}

// The named-network start flow: legacy claim + one fabric lease per manifest
// network, allocation fans everything into Networks, and the same start on an
// integration without a fabric fails LOUDLY instead of silently dropping
// connectivity (review Important 5).
func TestNamedNetworkStartFlow(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	db, cleanup := testDB(t)
	defer cleanup()
	ids := seedNamedNetworkFixture(t, db, "fabric-lab")

	sealer := testSealer(t)
	driver := &fakeDriver{}
	registry, err := runtime.NewRegistry(driver)
	if err != nil {
		t.Fatal(err)
	}
	auth := authorization.NewAuthorizer(db)
	service, err := NewService(db, auth, registry, sealer, 1, WithPublisher(&fakePublisher{}))
	if err != nil {
		t.Fatal(err)
	}
	actor := authorization.Principal{UserID: ids.UserID}
	created, err := service.StartTask(ctx, actor, ids.BoardID, ids.ModuleID, ids.TaskID, "named-net-key-0001")
	if err != nil {
		t.Fatalf("start: %v", err)
	}

	// One legacy claim + two named leases (front, data).
	var legacyCount, fabricCount int
	if err := db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM instance_network_leases WHERE instance_id=$1 AND released_at IS NULL AND fabric = ''`, created.UUID).Scan(&legacyCount); err != nil {
		t.Fatalf("count legacy: %v", err)
	}
	if legacyCount != 1 {
		t.Fatalf("legacy leases = %d, want 1", legacyCount)
	}
	if err := db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM instance_network_leases WHERE instance_id=$1 AND released_at IS NULL AND fabric = 'fabric-lab'`, created.UUID).Scan(&fabricCount); err != nil {
		t.Fatalf("count fabric leases: %v", err)
	}
	if fabricCount != 2 {
		t.Fatalf("fabric leases = %d, want 2 (front + data)", fabricCount)
	}

	// The orchestrator allocation fans every claim into Networks.
	claims, err := service.store.namedLeaseClaims(ctx, created.UUID, ids.IntegrationID)
	if err != nil {
		t.Fatalf("namedLeaseClaims: %v", err)
	}
	if len(claims) != 2 {
		t.Fatalf("named claims = %d, want 2", len(claims))
	}
	keys := map[string]bool{}
	for _, claim := range claims {
		keys[claim.Key] = true
		if claim.Fabric != "fabric-lab" {
			t.Fatalf("claim %q fabric = %q", claim.Key, claim.Fabric)
		}
	}
	if !keys["front"] || !keys["data"] {
		t.Fatalf("claims missing front/data: %v", keys)
	}

	// Reset reuses the same leases (idempotent per instance+network).
	if _, err := service.ActionTask(ctx, actor, ids.BoardID, ids.ModuleID, ids.TaskID, ActionReset, "reset-key-00000001"); err != nil {
		t.Fatalf("reset: %v", err)
	}
	var afterReset int
	if err := db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM instance_network_leases WHERE instance_id=$1 AND released_at IS NULL AND fabric='fabric-lab'`, created.UUID).Scan(&afterReset); err != nil {
		t.Fatalf("count after reset: %v", err)
	}
	if afterReset != 2 {
		t.Fatalf("fabric leases after reset = %d, want 2 (idempotent re-allocation)", afterReset)
	}
}

func TestNamedNetworkStartFailsLoudlyWithoutFabric(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	db, cleanup := testDB(t)
	defer cleanup()
	ids := seedNamedNetworkFixture(t, db, "") // no fabric configured

	sealer := testSealer(t)
	registry, err := runtime.NewRegistry(&fakeDriver{})
	if err != nil {
		t.Fatal(err)
	}
	auth := authorization.NewAuthorizer(db)
	service, err := NewService(db, auth, registry, sealer, 1, WithPublisher(&fakePublisher{}))
	if err != nil {
		t.Fatal(err)
	}
	actor := authorization.Principal{UserID: ids.UserID}
	_, err = service.StartTask(ctx, actor, ids.BoardID, ids.ModuleID, ids.TaskID, "no-fabric-key-0001")
	if err == nil {
		t.Fatal("named-network start without a fabric identity succeeded (silent drop)")
	}
	if !strings.Contains(err.Error(), "network.fabric") {
		t.Fatalf("error = %v, want actionable fabric guidance", err)
	}
	// Nothing leaked: no instance, no leases.
	var instanceCount int
	if err := db.Pool.QueryRow(ctx, `SELECT COUNT(*) FROM instance_network_leases WHERE integration_id=$1 AND released_at IS NULL`, ids.IntegrationID).Scan(&instanceCount); err != nil {
		t.Fatalf("count leases: %v", err)
	}
	if instanceCount != 0 {
		t.Fatalf("failed start leaked %d leases", instanceCount)
	}
}
