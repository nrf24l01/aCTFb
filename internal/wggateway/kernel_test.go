package wggateway

import (
	"context"
	"os/exec"
	"strings"
	"testing"
)

// wgAvailable reports whether the WireGuard kernel module and ip/wg tools
// are usable (requires a privileged container or host).
func wgAvailable(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("ip"); err != nil {
		t.Skip("ip not available")
	}
	if _, err := exec.LookPath("wg"); err != nil {
		t.Skip("wg not available")
	}
	// Try creating a throwaway interface to prove kernel support.
	testName := "actfb-wg-probe"
	cmd := exec.Command("ip", "link", "add", "dev", testName, "type", "wireguard")
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/tmp"}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Skipf("WireGuard kernel support unavailable: %v: %s", err, strings.TrimSpace(string(out)))
	}
	delCmd := exec.Command("ip", "link", "del", "dev", testName)
	delCmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/tmp"}
	_ = delCmd.Run()
	return "wg"
}

// N8 gate: real WireGuard interface creation, peer install with scoped
// AllowedIPs, revocation, and cleanup — in the current namespace (the
// privileged container's own network namespace is the routing context).
func TestKernelWireGuardInterfaceLifecycle(t *testing.T) {
	wgAvailable(t)
	ctx := context.Background()

	dev := wgDevice{name: "actfb-wg-test"}
	t.Cleanup(func() { _ = dev.DeleteInterface(ctx) })
	_ = dev.DeleteInterface(ctx) // clear leftovers

	// 1. Create interface with a listener.
	if err := dev.CreateInterface(ctx, 51820); err != nil {
		t.Fatalf("CreateInterface: %v", err)
	}

	// 2. Generate a server keypair and configure the address.
	serverPriv, _, err := GenerateKeypair()
	if err != nil {
		t.Fatalf("GenerateKeypair server: %v", err)
	}
	_ = serverPriv
	if err := dev.ConfigureAddress(ctx, "10.250.0.1/24"); err != nil {
		t.Fatalf("ConfigureAddress: %v", err)
	}

	// 3. Install one peer: Alice at tunnel 10.250.0.17/32. The gateway-side
	// AllowedIPs contain ONLY her tunnel address — never the lab subnet
	// (spec §7D: client AllowedIPs cannot expand access; server-side
	// AllowedIPs are the cryptokey routing identity).
	_, alicePub, err := GenerateKeypair()
	if err != nil {
		t.Fatalf("GenerateKeypair alice: %v", err)
	}
	if err := dev.AddPeer(ctx, alicePub, "10.250.0.17", 0); err != nil {
		t.Fatalf("AddPeer alice: %v", err)
	}

	// Verify the peer is installed with exactly the tunnel address.
	show, err := dev.Show(ctx)
	if err != nil {
		t.Fatalf("Show: %v", err)
	}
	if !strings.Contains(show, alicePub) || !strings.Contains(show, "10.250.0.17/32") {
		t.Fatalf("peer state = %s", show)
	}
	// The lab subnet must NOT appear in the gateway-side AllowedIPs.
	if strings.Contains(show, "10.10.1.0/24") {
		t.Fatal("lab subnet leaked into gateway AllowedIPs")
	}

	// 4. Install a second peer: Bob at 10.250.0.18/32.
	_, bobPub, err := GenerateKeypair()
	if err != nil {
		t.Fatalf("GenerateKeypair bob: %v", err)
	}
	if err := dev.AddPeer(ctx, bobPub, "10.250.0.18", 25); err != nil {
		t.Fatalf("AddPeer bob: %v", err)
	}
	show, err = dev.Show(ctx)
	if err != nil {
		t.Fatalf("Show after bob: %v", err)
	}
	if !strings.Contains(show, bobPub) || !strings.Contains(show, "10.250.0.18/32") {
		t.Fatal("bob peer not installed")
	}

	// 5. Bring up the interface.
	if err := dev.BringUp(ctx); err != nil {
		t.Fatalf("BringUp: %v", err)
	}

	// 6. Revoke Alice: the peer is removed, Bob unaffected.
	if err := dev.RemovePeer(ctx, alicePub); err != nil {
		t.Fatalf("RemovePeer alice: %v", err)
	}
	show, err = dev.Show(ctx)
	if err != nil {
		t.Fatalf("Show after revoke: %v", err)
	}
	if strings.Contains(show, alicePub) {
		t.Fatal("revoked peer still present")
	}
	if !strings.Contains(show, bobPub) {
		t.Fatal("bob peer lost on alice revoke")
	}

	// 7. Cleanup.
	if err := dev.DeleteInterface(ctx); err != nil {
		t.Fatalf("DeleteInterface: %v", err)
	}
	if dev.InterfaceExists(ctx) {
		t.Fatal("interface survived deletion")
	}
}

// N8: two peers behind one NAT with identical lab CIDRs — the gateway
// side distinguishes them by tunnel address; the lab subnet never appears
// as a peer identity.
func TestKernelWireGuardOverlappingLabs(t *testing.T) {
	wgAvailable(t)
	ctx := context.Background()

	dev := wgDevice{name: "actfb-wg-ol"}
	t.Cleanup(func() { _ = dev.DeleteInterface(ctx) })
	_ = dev.DeleteInterface(ctx)

	if err := dev.CreateInterface(ctx, 51821); err != nil {
		t.Fatalf("CreateInterface: %v", err)
	}
	if err := dev.ConfigureAddress(ctx, "10.250.1.1/24"); err != nil {
		t.Fatalf("ConfigureAddress: %v", err)
	}

	// Two learners, each with their own tunnel address, both routed to labs
	// that use 10.10.1.0/24 internally.
	_, alicePub, _ := GenerateKeypair()
	_, bobPub, _ := GenerateKeypair()
	if err := dev.AddPeer(ctx, alicePub, "10.250.1.17", 25); err != nil {
		t.Fatalf("AddPeer alice: %v", err)
	}
	if err := dev.AddPeer(ctx, bobPub, "10.250.1.18", 25); err != nil {
		t.Fatalf("AddPeer bob: %v", err)
	}

	show, err := dev.Show(ctx)
	if err != nil {
		t.Fatalf("Show: %v", err)
	}
	// Both tunnel addresses present, distinct.
	if !strings.Contains(show, "10.250.1.17/32") || !strings.Contains(show, "10.250.1.18/32") {
		t.Fatalf("both peers not installed: %s", show)
	}
	// No lab subnet in peer AllowedIPs.
	if strings.Contains(show, "10.10.1.0/24") {
		t.Fatal("lab subnet leaked into gateway peer config")
	}

	// Revoke alice: bob's grant unaffected.
	if err := dev.RemovePeer(ctx, alicePub); err != nil {
		t.Fatalf("RevokePeer alice: %v", err)
	}
	show, _ = dev.Show(ctx)
	if !strings.Contains(show, bobPub) {
		t.Fatal("bob lost on alice revoke")
	}
}

// Per-lab routing context: routes to two identical lab CIDRs land in
// separate namespaces so neither hijacks the other.
func TestKernelWireGuardRoutingContexts(t *testing.T) {
	wgAvailable(t)
	ctx := context.Background()

	nsA, nsB := "actfb-lab-a", "actfb-lab-b"
	t.Cleanup(func() {
		_ = DeleteNamespace(ctx, nsA)
		_ = DeleteNamespace(ctx, nsB)
	})
	_ = CreateNamespace(ctx, nsA)
	_ = CreateNamespace(ctx, nsB)

	devA := wgDevice{name: "actfb-wg-a", namespace: nsA}
	devB := wgDevice{name: "actfb-wg-b", namespace: nsB}
	t.Cleanup(func() {
		_ = devA.DeleteInterface(ctx)
		_ = devB.DeleteInterface(ctx)
	})

	// Each namespace holds its own WireGuard interface with the SAME lab
	// destination: the routing context (namespace) disambiguates.
	if err := devA.CreateInterface(ctx, 51830); err != nil {
		t.Fatalf("devA create: %v", err)
	}
	if err := devA.ConfigureAddress(ctx, "10.250.2.1/24"); err != nil {
		t.Fatalf("devA address: %v", err)
	}
	if err := devA.BringUp(ctx); err != nil {
		t.Fatalf("devA up: %v", err)
	}
	if err := devA.SetRoutingContext(ctx, "10.10.1.0/24", nsA); err != nil {
		t.Fatalf("devA route: %v", err)
	}
	if err := devB.CreateInterface(ctx, 51831); err != nil {
		t.Fatalf("devB create: %v", err)
	}
	if err := devB.ConfigureAddress(ctx, "10.250.2.2/24"); err != nil {
		t.Fatalf("devB address: %v", err)
	}
	if err := devB.BringUp(ctx); err != nil {
		t.Fatalf("devB up: %v", err)
	}
	if err := devB.SetRoutingContext(ctx, "10.10.1.0/24", nsB); err != nil {
		t.Fatalf("devB route: %v", err)
	}

	// Both interfaces hold routes to the same CIDR but in different routing
	// contexts — the repeated-CIDR requirement from spec §4.5.

	// Verify route isolation: nsA's route table shows devA only.
	outA, err := devA.runner()("ip", "route", "show", "10.10.1.0/24")
	if err != nil {
		t.Fatalf("route show A: %v", err)
	}
	if !strings.Contains(outA, "actfb-wg-a") {
		t.Fatalf("nsA route = %q", outA)
	}
	if strings.Contains(outA, "actfb-wg-b") {
		t.Fatal("nsA route leaked into nsB")
	}
	outB, err := devB.runner()("ip", "route", "show", "10.10.1.0/24")
	if err != nil {
		t.Fatalf("route show B: %v", err)
	}
	if !strings.Contains(outB, "actfb-wg-b") {
		t.Fatalf("nsB route = %q", outB)
	}
}
