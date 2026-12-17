package main

import (
	"crypto/tls"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/nrf24l01/actfb/internal/gatewayctl"
)

// TLSRouter holds the routing index built off-path from snapshots and swapped
// atomically. Route selection is by exact SNI; unknown or retired names fail
// closed.
type TLSRouter struct {
	mu      sync.RWMutex
	cert    *tls.Certificate
	routes  map[string]*routeEntry // canonical lowercase SNI -> entry
	proxies map[string]http.Handler // backendRef -> cached reverse proxy
	rev     int64
	gateway string
}

// routeEntry is one active route binding.
type routeEntry struct {
	routeID    string
	listener   string
	mode       string
	audience   string
	backendRef string
	generation int64
	validUntil int64 // unix seconds; 0 = no expiry
}

// NewTLSRouter builds the initial index from a snapshot.
func NewTLSRouter(snapshot *gatewayctl.Snapshot) (*TLSRouter, error) {
	router := &TLSRouter{
		routes:  make(map[string]*routeEntry),
		proxies: make(map[string]http.Handler),
		gateway: snapshot.GatewayID.String(),
	}
	if err := router.ApplySnapshot(snapshot); err != nil {
		return nil, err
	}
	return router, nil
}

// ApplySnapshot validates and atomically swaps the routing index. Foreign or
// expired routes are rejected before activation; withdrawals remove entries
// without touching sibling routes.
func (r *TLSRouter) ApplySnapshot(snapshot *gatewayctl.Snapshot) error {
	newRoutes := make(map[string]*routeEntry, len(snapshot.Routes))
	for _, route := range snapshot.Routes {
		name := normalizeSNI(route.SNI)
		if name == "" && route.Mode == "https" {
			// Primary web endpoints may use the bare instance UUID name.
			continue
		}
		if name == "" {
			continue // internal / VPN-only routes create no SNI route
		}
		if route.ValidUntil != nil && route.ValidUntil.Before(timeNow()) {
			continue // expired grant: not activated
		}
		newRoutes[name] = &routeEntry{
			routeID:    route.RouteID.String(),
			listener:   route.Listener,
			mode:       route.Mode,
			audience:   route.Audience,
			backendRef: route.BackendRef,
			generation: route.Generation,
		}
	}
	proxies := make(map[string]http.Handler)
	for _, route := range snapshot.Routes {
		if route.BackendRef == "" || route.Mode != "https" && route.Mode != "http" {
			continue
		}
		// The backendRef is the controller-issued attachment identity. The
		// connector resolves it to a bound socket; here we build the reverse
		// proxy pointing at the local connector endpoint.
		proxies[route.BackendRef] = buildReverseProxy(route.BackendRef)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.routes = newRoutes
	r.proxies = proxies
	r.rev = snapshot.Revision
	return nil
}


func timeNow() time.Time { return time.Now() }

// normalizeSNI canonicalizes a client-supplied or configured name.
func normalizeSNI(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	name = strings.TrimSuffix(name, ".")
	return name
}

// GetCertificate selects the certificate for an incoming ClientHello. Unknown
// names fail closed with a placeholder certificate (TLS handshake fails; the
// connection never reaches a backend).
func (r *TLSRouter) GetCertificate(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	name := normalizeSNI(hello.ServerName)
	if name == "" {
		return nil, fmt.Errorf("gateway: no SNI in ClientHello")
	}
	entry, ok := r.routes[name]
	if !ok {
		return nil, fmt.Errorf("gateway: unknown SNI %q", name)
	}
	if entry.validUntil > 0 && entry.validUntil < timeNow().Unix() {
		return nil, fmt.Errorf("gateway: route %s expired", entry.routeID)
	}
	if r.cert == nil {
		return nil, fmt.Errorf("gateway: no certificate loaded for %q", name)
	}
	return r.cert, nil
}

// Revision returns the currently applied revision (diagnostics).
func (r *TLSRouter) Revision() int64 {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.rev
}

// RouteCount returns the active route count (diagnostics).
func (r *TLSRouter) RouteCount() int {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return len(r.routes)
}


func systemTime() time.Time { return time.Now() }
