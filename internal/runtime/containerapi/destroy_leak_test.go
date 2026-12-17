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

// Review Important 6: reclaiming one instance's networks must remove BOTH the
// primary bridge and every named-network segment — a leak would exhaust the
// daemon's address pool platform-wide.
func TestRealRemoveInstanceNetworksReclaimsAll(t *testing.T) {
	if dockerSocketAvailable(t) == "" {
		t.Skip("docker daemon unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	dockerBin := "docker"
	if _, err := exec.LookPath(dockerBin); err != nil {
		t.Skip("docker binary unavailable")
	}

	client, err := NewUnix("docker", "/var/run/docker.sock")
	if err != nil {
		t.Fatalf("client: %v", err)
	}
	if err := client.Ping(ctx); err != nil {
		t.Skipf("daemon unavailable: %v", err)
	}

	subject := uuid.New()
	driver, err := New(Config{DriverName: "docker", NodeKind: "CONTAINER"})
	if err != nil {
		t.Fatalf("driver: %v", err)
	}
	_ = err

	primary := runtime.SanitizeName("actfb", subject.String())
	extra := runtime.SanitizeName("actfb-net", subject.String(), "data")
	secondary := runtime.SanitizeName("actfb-net", subject.String(), "front")
	cleanup := func() {
		for _, name := range []string{primary, extra, secondary} {
			_ = exec.Command(dockerBin, "network", "rm", name).Run()
		}
	}
	defer cleanup()
	cleanup()

	// Three instance-owned networks: one primary, two named segments.
	if _, err := client.EnsureNetwork(ctx, NetworkSpec{
		Name: primary, Internal: true,
		Labels: instanceNetworkLabels(subject, "primary"),
	}); err != nil {
		t.Fatalf("ensure primary: %v", err)
	}
	if _, err := client.EnsureNetwork(ctx, NetworkSpec{
		Name: extra, Internal: true, Subnet: "10.91.1.0/24", Gateway: "10.91.1.1",
		Labels: instanceNetworkLabels(subject, "data"),
	}); err != nil {
		t.Fatalf("ensure extra data: %v", err)
	}
	if _, err := client.EnsureNetwork(ctx, NetworkSpec{
		Name: secondary, Internal: true, Subnet: "10.91.2.0/24", Gateway: "10.91.2.1",
		Labels: instanceNetworkLabels(subject, "front"),
	}); err != nil {
		t.Fatalf("ensure extra front: %v", err)
	}

	instanceNetworks := func() []string {
		out, err := exec.Command(dockerBin, "network", "ls",
			"--filter", "label=actfb.instance="+subject.String(),
			"--format", "{{.Name}}").CombinedOutput()
		if err != nil {
			t.Fatalf("list: %v (%s)", err, strings.TrimSpace(string(out)))
		}
		names := []string{}
		for _, name := range strings.Split(strings.TrimSpace(string(out)), "\n") {
			if strings.TrimSpace(name) != "" {
				names = append(names, strings.TrimSpace(name))
			}
		}
		return names
	}

	if got := len(instanceNetworks()); got != 3 {
		t.Fatalf("setup: %d instance networks, want 3", got)
	}

	driver.removeInstanceNetworks(ctx, client, subject)

	if remaining := instanceNetworks(); len(remaining) != 0 {
		t.Fatalf("instance networks leaked after reclaim: %v", remaining)
	}
}

func instanceNetworkLabels(subject uuid.UUID, key string) map[string]string {
	return map[string]string{
		runtime.LabelManaged:  "true",
		runtime.LabelInstance: subject.String(),
		runtime.LabelDriver:   "docker",
		"actfb.kind":          "instance-network",
		"actfb.network":       key,
	}
}
