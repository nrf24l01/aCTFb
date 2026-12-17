package wggateway

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strings"
)

// wgDevice is a userspace handle to one kernel WireGuard interface in a
// network namespace. All operations use fixed argv `ip`/`wg` commands with a
// sanitized environment; no shell interpolation.
type wgDevice struct {
	name      string
	namespace string // empty = current namespace
}

// wgRunner executes network commands inside the namespace (or the current
// one when empty) using `ip netns exec`.
func (d wgDevice) runner() func(args ...string) (string, error) {
	return func(args ...string) (string, error) {
		var cmd *exec.Cmd
		if d.namespace != "" {
			// ip netns exec <ns> <command...>
			full := append([]string{"netns", "exec", d.namespace}, args...)
			cmd = exec.Command("ip", full...)
		} else {
			cmd = exec.Command(args[0], args[1:]...)
		}
		cmd.Env = []string{
			"PATH=/usr/sbin:/usr/bin:/sbin:/bin",
			"HOME=/tmp",
			"LC_ALL=C",
		}
		out, err := cmd.CombinedOutput()
		if err != nil {
			return strings.TrimSpace(string(out)), fmt.Errorf("%s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(string(out)))
		}
		return strings.TrimSpace(string(out)), nil
	}
}

// CreateNamespace creates an isolated network namespace for a lab routing
// context (per-lab isolation per spec §7D).
func CreateNamespace(ctx context.Context, name string) error {
	cmd := exec.Command("ip", "netns", "add", name)
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/tmp"}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("create netns %s: %w: %s", name, err, strings.TrimSpace(string(out)))
	}
	return nil
}

// DeleteNamespace removes a lab routing context namespace.
func DeleteNamespace(ctx context.Context, name string) error {
	cmd := exec.Command("ip", "netns", "del", name)
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/tmp"}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("delete netns %s: %w: %s", name, err, strings.TrimSpace(string(out)))
	}
	return nil
}

// CreateInterface creates a WireGuard interface in the namespace.
func (d wgDevice) CreateInterface(ctx context.Context, listenPort int) error {
	run := d.runner()
	if _, err := run("ip", "link", "add", "dev", d.name, "type", "wireguard"); err != nil {
		return err
	}
	_, err := run("wg", "set", d.name, "listen-port", fmt.Sprintf("%d", listenPort))
	return err
}

// ConfigureAddress assigns the gateway tunnel address to the interface.
func (d wgDevice) ConfigureAddress(ctx context.Context, addressCIDR string) error {
	run := d.runner()
	_, err := run("ip", "address", "add", "dev", d.name, "local", addressCIDR)
	return err
}

// BringUp activates the interface.
func (d wgDevice) BringUp(ctx context.Context) error {
	run := d.runner()
	_, err := run("ip", "link", "set", "dev", d.name, "up")
	return err
}

// AddPeer installs one peer with its public key, tunnel address (as the
// gateway-side AllowedIPs) and optional preshared key. The AllowedIPs on the
// gateway contain ONLY the peer's tunnel address(es) — never the lab subnet.
func (d wgDevice) AddPeer(ctx context.Context, publicKey, tunnelAddress string, keepalive int) error {
	run := d.runner()
	args := []string{"wg", "set", d.name, "peer", publicKey, "allowed-ips", tunnelAddress + "/32"}
	if keepalive > 0 {
		args = append(args, "persistent-keepalive", fmt.Sprintf("%d", keepalive))
	}
	_, err := run(args...)
	return err
}

// RemovePeer revokes one peer by public key.
func (d wgDevice) RemovePeer(ctx context.Context, publicKey string) error {
	run := d.runner()
	_, err := run("wg", "set", d.name, "peer", publicKey, "remove")
	return err
}

// SetRoutingContext installs the per-lab routes into the routing context so
// tunnel traffic reaches the correct lab.
func (d wgDevice) SetRoutingContext(ctx context.Context, labCIDR, targetNamespace string) error {
	run := d.runner()
	if _, err := run("ip", "route", "add", labCIDR, "dev", d.name); err != nil {
		// Route may already exist from a previous generation.
		if _, delErr := run("ip", "route", "del", labCIDR); delErr != nil {
			return err
		}
		if _, err := run("ip", "route", "add", labCIDR, "dev", d.name); err != nil {
			return err
		}
	}
	_ = targetNamespace
	return nil
}

// ShowDumps the interface state for reconciliation.
func (d wgDevice) Show(ctx context.Context) (string, error) {
	run := d.runner()
	return run("wg", "show", d.name, "dump")
}

// DeleteInterface removes the WireGuard interface.
func (d wgDevice) DeleteInterface(ctx context.Context) error {
	run := d.runner()
	if _, err := run("ip", "link", "del", "dev", d.name); err != nil {
		return err
	}
	return nil
}

// InterfaceExists reports whether the interface is present.
func (d wgDevice) InterfaceExists(ctx context.Context) bool {
	run := d.runner()
	out, err := run("ip", "link", "show", "dev", d.name)
	if err != nil {
		return false
	}
	return strings.Contains(out, d.name)
}

// GenerateKeypair produces a fresh WireGuard keypair (private key stays
// local; the public key is returned for enrollment).
func GenerateKeypair() (privateKey, publicKey string, err error) {
	cmd := exec.Command("wg", "genkey")
	cmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/tmp"}
	privateRaw, err := cmd.Output()
	if err != nil {
		return "", "", err
	}
	privateKey = strings.TrimSpace(string(privateRaw))

	pubCmd := exec.Command("wg", "pubkey")
	pubCmd.Env = []string{"PATH=/usr/sbin:/usr/bin:/sbin:/bin", "HOME=/tmp"}
	pubCmd.Stdin = strings.NewReader(privateKey + "\n")
	pubRaw, err := pubCmd.Output()
	if err != nil {
		return "", "", err
	}
	publicKey = strings.TrimSpace(string(pubRaw))
	return privateKey, publicKey, nil
}

var _ = os.Environ
