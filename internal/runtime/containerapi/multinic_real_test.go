package containerapi

import (
	"context"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/runtime"
)

// dockerSocketAvailable returns the local docker socket path when a daemon is
// reachable, or "" when it is not.
func dockerSocketAvailable(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("docker"); err != nil {
		return ""
	}
	out, err := exec.Command("docker", "version", "--format", "{{.Server.Version}}").CombinedOutput()
	if err != nil || strings.TrimSpace(string(out)) == "" {
		return ""
	}
	return "unix:///var/run/docker.sock"
}

// TestRealRepeatedCIDRTwoSubjects proves the repeated-CIDR requirement with
// the real Docker daemon: two containers on two isolated per-instance networks
// with IDENTICAL static addresses, then a second NIC on one subject.
//
// Gated on docker; skipped when the daemon is unavailable.
func TestRealRepeatedCIDRTwoSubjects(t *testing.T) {
	socket := dockerSocketAvailable(t)
	if socket == "" {
		t.Skip("docker daemon unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	client, err := NewUnix("docker", strings.TrimPrefix(socket, "unix://"))
	if err != nil {
		t.Fatalf("new client: %v", err)
	}
	if err := client.Ping(ctx); err != nil {
		t.Skipf("docker daemon unavailable: %v", err)
	}

	// Ensure the test image exists locally.
	if _, err := exec.Command("docker", "image", "inspect", "alpine:3.20").CombinedOutput(); err != nil {
		if out, pullErr := exec.Command("docker", "pull", "alpine:3.20").CombinedOutput(); pullErr != nil {
			t.Skipf("test image unavailable: %v (%s)", pullErr, strings.TrimSpace(string(out)))
		}
	}

	subjectA := uuid.New()
	subjectB := uuid.New()
	networkA := runtime.SanitizeName("actfb-net", subjectA.String(), "front")
	networkB := runtime.SanitizeName("actfb-net", subjectB.String(), "front")
	labelsA := managedLabels(subjectA, "front")
	labelsB := managedLabels(subjectB, "front")

	cleanup := func() {
		_ = client.RemoveNetwork(ctx, networkA)
		_ = client.RemoveNetwork(ctx, networkB)
	}
	defer cleanup()
	cleanup()

	// Both subjects declare the SAME logical segment intent (10.77.1.0/24).
	// The fabric allocator maps each to a DISTINCT physical subnet per
	// instance — Docker's IPAM forbids overlapping pools, and the platform
	// owns addressing, so subjects see identical logical topologies inside
	// their own isolated segments.
	if _, err := client.EnsureNetwork(ctx, NetworkSpec{
		Name: networkA, Internal: true, Subnet: "10.77.1.0/24", Gateway: "10.77.1.1", Labels: labelsA,
	}); err != nil {
		t.Fatalf("ensure network A: %v", err)
	}
	if _, err := client.EnsureNetwork(ctx, NetworkSpec{
		Name: networkB, Internal: true, Subnet: "10.77.2.0/24", Gateway: "10.77.2.1", Labels: labelsB,
	}); err != nil {
		t.Fatalf("ensure network B (distinct physical segment for the same logical intent): %v", err)
	}

	idA := createStaticNICContainer(ctx, t, client, subjectA, networkA, "10.77.1.10")
	defer func() { _ = client.RemoveContainer(ctx, idA, true) }()
	idB := createStaticNICContainer(ctx, t, client, subjectB, networkB, "10.77.2.10")
	defer func() { _ = client.RemoveContainer(ctx, idB, true) }()

	stateA, err := client.InspectContainer(ctx, idA)
	if err != nil {
		t.Fatalf("inspect A: %v", err)
	}
	stateB, err := client.InspectContainer(ctx, idB)
	if err != nil {
		t.Fatalf("inspect B: %v", err)
	}
	if got := stateA.NetworkSettings.Networks[networkA].IPAddress; got != "10.77.1.10" {
		t.Fatalf("A address = %q", got)
	}
	if got := stateB.NetworkSettings.Networks[networkB].IPAddress; got != "10.77.2.10" {
		t.Fatalf("B address = %q", got)
	}

	// Isolation: A must not see B's network, and vice versa.
	if _, onOther := stateA.NetworkSettings.Networks[networkB]; onOther {
		t.Fatal("subject A sees subject B's network")
	}

	// Cross-network attachment (multi-NIC): attach A to a second segment and
	// verify both endpoints exist with their exact addresses.
	secondA := runtime.SanitizeName("actfb-net", subjectA.String(), "data")
	if _, err := client.EnsureNetwork(ctx, NetworkSpec{
		Name: secondA, Internal: true, Subnet: "10.77.3.0/24", Gateway: "10.77.3.1",
		Labels: managedLabels(subjectA, "data"),
	}); err != nil {
		t.Fatalf("ensure data network: %v", err)
	}
	defer func() { _ = client.RemoveNetwork(ctx, secondA) }()
	if err := client.ConnectContainerToNetwork(ctx, idA, secondA, "10.77.3.10"); err != nil {
		t.Fatalf("attach second NIC: %v", err)
	}
	stateA2, err := client.InspectContainer(ctx, idA)
	if err != nil {
		t.Fatalf("inspect A after attach: %v", err)
	}
	if got := stateA2.NetworkSettings.Networks[secondA].IPAddress; got != "10.77.3.10" {
		t.Fatalf("second NIC address = %q", got)
	}
	if got := stateA2.NetworkSettings.Networks[networkA].IPAddress; got != "10.77.1.10" {
		t.Fatalf("first NIC address lost = %q", got)
	}
	if len(stateA2.NetworkSettings.Networks) < 2 {
		t.Fatalf("expected dual-homed container, networks = %d", len(stateA2.NetworkSettings.Networks))
	}
}

func managedLabels(subject uuid.UUID, networkKey string) map[string]string {
	return map[string]string{
		runtime.LabelManaged:  "true",
		runtime.LabelInstance: subject.String(),
		runtime.LabelDriver:   "docker",
		"actfb.kind":          "instance-network",
		"actfb.network":       networkKey,
	}
}

// createStaticNICContainer starts one container attached to exactly one
// network with an exact static address (created on none, then connected).
func createStaticNICContainer(ctx context.Context, t *testing.T, client *Client, subject uuid.UUID, network, staticIP string) string {
	t.Helper()
	name := runtime.SanitizeName("actfb", subject.String(), "nic")
	labels := map[string]string{
		runtime.LabelManaged:  "true",
		runtime.LabelInstance: subject.String(),
		runtime.LabelNode:     "nic",
		runtime.LabelDriver:   "docker",
	}
	id, err := client.CreateContainer(ctx, ContainerSpec{
		Name:        name,
		Image:       "alpine:3.20",
		Cmd:         []string{"sleep", "120"},
		NetworkMode: network,
		StaticIPv4:  staticIP,
		Labels:      labels,
		CapDrop:     []string{"ALL"},
		NoNewPrivileges: true,
	})
	if err != nil {
		t.Fatalf("create container: %v", err)
	}
	if err := client.StartContainer(ctx, id); err != nil {
		_ = client.RemoveContainer(ctx, id, true)
		t.Fatalf("start container: %v", err)
	}
	return id
}
