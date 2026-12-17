package http

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/nrf24l01/actfb/internal/attackdefense"
)

// The production adapter must not strip the /git prefix: the Smart HTTP
// backend's own gate expects the full /git/r/ path (Critical review finding).
// Proven at the exact composition used by cmd/backend routes.
func TestGitSmartHTTPAdapterMountsWithoutStripPrefix(t *testing.T) {
	handler := NewGitSmartHTTPHandler(&attackdefense.GitService{})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/git/r/r-some-repo.git/info/refs?service=git-upload-pack", nil)
	handler.ServeHTTP(rec, req)

	// A 401 proves the request reached the backend's authorization gate. A
	// 404 means the mount swallowed the prefix and the backend never saw it.
	if rec.Code == http.StatusNotFound {
		t.Fatalf("adapter returned 404: the /git prefix strip breaks the backend gate")
	}
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401 from the authorization gate", rec.Code)
	}
	if !strings.Contains(rec.Header().Get("WWW-Authenticate"), "Basic") {
		t.Fatal("missing WWW-Authenticate challenge")
	}
}
