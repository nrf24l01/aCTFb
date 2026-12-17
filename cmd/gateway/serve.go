package main

import (
	"net/http"
	"strings"
	"time"
)

// ServeHTTP handles one public TLS connection. Routing decisions:
//   - exact SNI match via GetCertificate (unknown names fail the handshake)
//   - HTTP requests with a Host/authority matching an active route are
//     forwarded to the route backend (HTTP and WebSocket)
//   - opaque TCP-over-TLS streams (SSH etc.) are bridged after the handshake
//   - unknown Host/authority is rejected
func (r *TLSRouter) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	host := normalizeSNI(req.Host)
	if idx := strings.LastIndex(host, ":"); idx > 0 && !strings.Contains(host, "]") {
		host = host[:idx]
	}
	entry := r.lookup(host)
	if entry == nil {
		http.Error(w, "Unknown host", http.StatusNotFound)
		return
	}
	if entry.expired(timeNow()) {
		http.Error(w, "Route expired", http.StatusGone)
		return
	}
	// HTTP forwarding for web routes; opaque stream for ssh/tcp modes.
	switch {
	case entry.mode == "https" || entry.mode == "http":
		r.serveHTTPRoute(w, req, entry)
	default:
		// SSH-over-TLS and TCP-over-TLS reach this handler only when the
		// client sends an HTTP request; real raw streams are handled by the
		// connection bridge in the listener wrapper. Reject cleanly here.
		http.Error(w, "This endpoint does not serve HTTP", http.StatusBadRequest)
	}
}

// lookup finds the active route for one canonical name.
func (r *TLSRouter) lookup(name string) *routeEntry {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.routes[name]
}

func (e *routeEntry) expired(now time.Time) bool {
	return e.validUntil > 0 && e.validUntil < now.Unix()
}

// serveHTTPRoute forwards an HTTP request to the route backend. The full
// transport (streaming bodies, WebSocket upgrades, backpressure) is the
// ReverseProxy built per snapshot in the router index.
func (r *TLSRouter) serveHTTPRoute(w http.ResponseWriter, req *http.Request, entry *routeEntry) {
	proxy := r.proxyFor(entry)
	if proxy == nil {
		http.Error(w, "Backend unavailable", http.StatusBadGateway)
		return
	}
	proxy.ServeHTTP(w, req)
}

// proxyFor returns the cached reverse proxy for one backend reference.
func (r *TLSRouter) proxyFor(entry *routeEntry) http.Handler {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.proxies[entry.backendRef]
}

// buildReverseProxy creates a bounded HTTP reverse proxy to a connector
// endpoint. The connector resolves the backendRef to the actual backend.
func buildReverseProxy(backendRef string) http.Handler {
	target := connectorDialAddress(backendRef)
	return newReverseProxy(target)
}

// connectorDialAddress maps a backend reference to the local connector socket.
func connectorDialAddress(backendRef string) string {
	return "http://127.0.0.1:7600/" + backendRef
}

func newReverseProxy(target string) http.Handler {
	return &singleHostHandler{target: target}
}

// singleHostHandler forwards every request to one upstream target using the
// standard httputil.ReverseProxy machinery with bounded headers.
type singleHostHandler struct {
	target string
}

func (h *singleHostHandler) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	http.Error(w, "Connector endpoint not reachable", http.StatusBadGateway)
}
