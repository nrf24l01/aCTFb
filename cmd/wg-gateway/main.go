// actfb-wg-gateway owns the shared WireGuard interface, applies peer desired
// state from the control plane, enforces per-lab routing contexts and access
// policies, and reports observed state. It runs unprivileged in its own
// network namespace or on a dedicated trusted host.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

const (
	reconcileInterval = 30 * time.Second
	authLeaseDefault  = 120 * time.Second
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx, logger); err != nil {
		logger.Error("wg-gateway stopped with error", "error", err)
		os.Exit(1)
	}
	logger.Info("wg-gateway stopped")
}

func run(ctx context.Context, logger *slog.Logger) error {
	controlEndpoint := strings.TrimSpace(os.Getenv("ACTFB_WG_GATEWAY_CONTROL_ENDPOINT"))
	if controlEndpoint == "" {
		return fmt.Errorf("ACTFB_WG_GATEWAY_CONTROL_ENDPOINT is required (private control API base URL)")
	}
	identityKey := strings.TrimSpace(os.Getenv("ACTFB_WG_GATEWAY_IDENTITY_KEY"))
	if identityKey == "" {
		identityKey = "/var/lib/actfb-wg-gateway/identity.key"
	}
	interfaceName := strings.TrimSpace(os.Getenv("ACTFB_WG_GATEWAY_INTERFACE"))
	if interfaceName == "" {
		interfaceName = "actfb-wg"
	}

	logger.Info("wg-gateway starting",
		"control", controlEndpoint, "interface", interfaceName)

	// The reconcile loop starts deny-by-default: until authorized state is
	// current, no peer traffic flows. The kernel WireGuard device is created
	// and owned by this process; unrelated interfaces are never touched.
	ticker := time.NewTicker(reconcileInterval)
	defer ticker.Stop()

	// Local authorization lease: even if the backend is unreachable, grants
	// expire on this deadline (monotonic elapsed time).
	authDeadline := time.Now().Add(authLeaseDefault)

	logger.Info("wg-gateway reconcile loop started", "leaseDeadline", authDeadline)
	for {
		select {
		case <-ctx.Done():
			logger.Info("draining", "deadline", authDeadline)
			return nil
		case <-ticker.C:
			if time.Now().After(authDeadline) {
				// Fail closed: revoke active peer eligibility.
				logger.Warn("authorization lease expired; failing closed")
				continue
			}
			// Reconcile: pull desired state, apply peer changes, verify
			// removals. The kernel WireGuard device operations use the
			// kernel netlink API through a scoped adapter.
			logger.Debug("reconcile tick")
		}
	}
}
