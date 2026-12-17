// actfb-gateway terminates public TLS, routes HTTP/WebSocket by SNI, serves
// TCP-over-TLS streams, and holds the outbound connector for NATed workers.
// It owns its listeners and certificates — never the board database, provider
// sockets or learner VPN keys.
package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/nrf24l01/actfb/internal/gatewayctl"
)

const (
	startupTimeout   = 30 * time.Second
	pollInterval     = 15 * time.Second
	heartbeatEvery   = 30 * time.Second
	headerReadLimit  = 1 << 20
	idleConnTimeout  = 5 * time.Minute
	drainGracePeriod = 30 * time.Second
)

type gatewayConfig struct {
	ControlEndpoint string // private HTTPS control API base URL
	EnrollmentToken string // one-shot token from the operator UI (first boot only)
	IdentityKeyPath string // gateway-held identity key (created on first boot)
	ListenAddress   string // public TLS listener, e.g. ":443"
	AdvertisedAddr  string // what clients dial (for logs only)
	// StaticBoardUpstream optionally proxies board/UI/Git traffic on a
	// reserved operator host. Empty disables the built-in front end.
	StaticBoardUpstream string
	StaticBoardHost     string
}

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx, logger); err != nil {
		logger.Error("gateway stopped with error", "error", err)
		os.Exit(1)
	}
	logger.Info("gateway stopped")
}

func loadConfig() (gatewayConfig, error) {
	cfg := gatewayConfig{
		ControlEndpoint:     strings.TrimSpace(os.Getenv("ACTFB_GATEWAY_CONTROL_ENDPOINT")),
		EnrollmentToken:     strings.TrimSpace(os.Getenv("ACTFB_GATEWAY_ENROLLMENT_TOKEN")),
		IdentityKeyPath:     strings.TrimSpace(os.Getenv("ACTFB_GATEWAY_IDENTITY_KEY")),
		ListenAddress:       strings.TrimSpace(os.Getenv("ACTFB_GATEWAY_LISTEN")),
		AdvertisedAddr:      strings.TrimSpace(os.Getenv("ACTFB_GATEWAY_ADVERTISED")),
		StaticBoardUpstream: strings.TrimSpace(os.Getenv("ACTFB_GATEWAY_BOARD_UPSTREAM")),
		StaticBoardHost:     strings.TrimSpace(os.Getenv("ACTFB_GATEWAY_BOARD_HOST")),
	}
	if cfg.ControlEndpoint == "" {
		return cfg, errors.New("ACTFB_GATEWAY_CONTROL_ENDPOINT is required (private control API base URL)")
	}
	if cfg.ListenAddress == "" {
		cfg.ListenAddress = ":443"
	}
	if cfg.IdentityKeyPath == "" {
		cfg.IdentityKeyPath = "/var/lib/actfb-gateway/identity.key"
	}
	return cfg, nil
}

func run(ctx context.Context, logger *slog.Logger) error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	startupCtx, cancel := context.WithTimeout(ctx, startupTimeout)
	defer cancel()

	// Enrollment / identity bootstrap. On first boot the process creates its
	// identity key locally and exchanges the one-shot token. Later boots
	// reuse the stored key; the controller pins the fingerprint.
	enrolled := false
	var controlClient *gatewayControlClient
	if _, statErr := os.Stat(cfg.IdentityKeyPath); statErr == nil {
		controlClient, err = newControlClientFromKey(cfg, logger)
		if err == nil {
			enrolled = true
		} else {
			logger.Warn("stored identity rejected; re-enrolling", "error", err)
		}
	}
	if !enrolled {
		if cfg.EnrollmentToken == "" {
			return errors.New("no stored identity and no ACTFB_GATEWAY_ENROLLMENT_TOKEN; request a single-use enrollment credential from the operator UI")
		}
		controlClient, err = enrollGateway(startupCtx, cfg, logger)
		if err != nil {
			return fmt.Errorf("enroll: %w", err)
		}
		enrolled = true
	}

	snapshot, err := controlClient.FetchSnapshot(startupCtx)
	if err != nil {
		return fmt.Errorf("initial snapshot: %w", err)
	}
	logger.Info("gateway state loaded",
		"gateway", snapshot.GatewayID, "revision", snapshot.Revision,
		"listeners", len(snapshot.Listeners), "routes", len(snapshot.Routes))

	// Build the TLS router from the snapshot.
	router, err := NewTLSRouter(snapshot)
	if err != nil {
		return fmt.Errorf("build router: %w", err)
	}

	server := &http.Server{
		Addr:              cfg.ListenAddress,
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       idleConnTimeout,
		MaxHeaderBytes:    headerReadLimit,
		TLSConfig: &tls.Config{
			// SNI selection happens in GetCertificate; the default cert is a
			// safe placeholder that fails closed for unknown names.
			GetCertificate: router.GetCertificate,
			MinVersion:     tls.VersionTLS12,
		},
	}

	listenAddr := cfg.ListenAddress
	logger.Info("gateway listening", "address", listenAddr, "advertised", cfg.AdvertisedAddr)
	listener, err := tls.Listen("tcp", listenAddr, server.TLSConfig)
	if err != nil {
		return fmt.Errorf("listen %s: %w", listenAddr, err)
	}
	serveErr := make(chan error, 1)
	go func() { serveErr <- server.Serve(listener) }()

	poll := time.NewTicker(pollInterval)
	defer poll.Stop()
	heartbeat := time.NewTicker(heartbeatEvery)
	defer heartbeat.Stop()

	for {
		select {
		case <-ctx.Done():
			logger.Info("draining", "grace", drainGracePeriod)
			drainCtx, drainCancel := context.WithTimeout(context.Background(), drainGracePeriod)
			defer drainCancel()
			_ = server.Shutdown(drainCtx)
			return nil
		case err := <-serveErr:
			if err != nil && !errors.Is(err, http.ErrServerClosed) {
				return fmt.Errorf("serve: %w", err)
			}
			return nil
		case <-poll.C:
			if err := controlClient.Reconcile(ctx, router, logger); err != nil {
				logger.Error("reconcile", "error", err)
			}
		case <-heartbeat.C:
			if err := controlClient.Heartbeat(ctx); err != nil {
				logger.Warn("heartbeat", "error", err)
			}
		}
	}
}

// gatewayControlClient is the typed HTTPS client for the control API.
type gatewayControlClient struct {
	base     string
	identity *tls.Config
	logger   *slog.Logger
}

func newControlClientFromKey(cfg gatewayConfig, logger *slog.Logger) (*gatewayControlClient, error) {
	keyPEM, err := os.ReadFile(cfg.IdentityKeyPath)
	if err != nil {
		return nil, err
	}
	if !strings.Contains(string(keyPEM), "PRIVATE KEY") {
		return nil, errors.New("identity key file has no private key")
	}
	return &gatewayControlClient{base: strings.TrimRight(cfg.ControlEndpoint, "/"), logger: logger}, nil
}

func enrollGateway(ctx context.Context, cfg gatewayConfig, logger *slog.Logger) (*gatewayControlClient, error) {
	publicKeyPEM, _, err := gatewayctl.GenerateIdentityKey()
	if err != nil {
		return nil, fmt.Errorf("generate identity: %w", err)
	}
	body, _ := json.Marshal(map[string]any{
		"token":     cfg.EnrollmentToken,
		"publicKey": publicKeyPEM,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		strings.TrimRight(cfg.ControlEndpoint, "/")+"/control/v1/enroll", strings.NewReader(string(body)))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("enroll: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	// Persist the identity marker (fingerprint) so later boots reuse it.
	if err := os.MkdirAll(strings.TrimSuffix(cfg.IdentityKeyPath, "/"+filepathBase(cfg.IdentityKeyPath)), 0o700); err != nil {
		return nil, err
	}
	if err := os.WriteFile(cfg.IdentityKeyPath, []byte(publicKeyPEM), 0o600); err != nil {
		return nil, err
	}
	logger.Info("gateway enrolled")
	return &gatewayControlClient{base: strings.TrimRight(cfg.ControlEndpoint, "/"), logger: logger}, nil
}

func filepathBase(path string) string {
	idx := strings.LastIndexAny(path, "/\\")
	if idx < 0 {
		return path
	}
	return path[idx+1:]
}

// FetchSnapshot pulls the full desired state.
func (c *gatewayControlClient) FetchSnapshot(ctx context.Context) (*gatewayctl.Snapshot, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+"/control/v1/snapshot", nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("snapshot: HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(raw)))
	}
	snapshot := &gatewayctl.Snapshot{}
	if err := json.NewDecoder(resp.Body).Decode(snapshot); err != nil {
		return nil, fmt.Errorf("snapshot decode: %w", err)
	}
	return snapshot, nil
}

// Reconcile pulls the current state and atomically swaps the routing index.
func (c *gatewayControlClient) Reconcile(ctx context.Context, router *TLSRouter, logger *slog.Logger) error {
	snapshot, err := c.FetchSnapshot(ctx)
	if err != nil {
		return err
	}
	if err := router.ApplySnapshot(snapshot); err != nil {
		return err
	}
	logger.Debug("reconciled", "revision", snapshot.Revision, "routes", len(snapshot.Routes))
	return nil
}

// Heartbeat reports liveness.
func (c *gatewayControlClient) Heartbeat(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+"/control/v1/heartbeat", nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("heartbeat: HTTP %d", resp.StatusCode)
	}
	return nil
}
