package http

import (
	"context"
	"net/http"
	"strings"

	"github.com/nrf24l01/actfb/internal/attackdefense"
)

// NewGitSmartHTTPHandler adapts the GitService into the Smart HTTP transport
// handler mounted outside the JSON API.
func NewGitSmartHTTPHandler(service *attackdefense.GitService) http.Handler {
	backend := NewGitSmartHTTP(GitBackendOptions{
		RepoRoot: service.Root(),
		Authenticate: func(r *http.Request) string {
			return extractGitToken(r)
		},
		Authorize: func(ctx context.Context, repoID, token, service2 string, write bool) error {
			return service.Authorize(ctx, repoID, token, service2, write)
		},
		OnPush: func(ctx context.Context, repoID, head string) error {
			return service.OnPush(ctx, repoID, head)
		},
	})
	// No StripPrefix: the backend's own gate matches the full /git/r/ path.
	// Stripping here made every production request a 404 (review Critical 2).
	mount := http.NewServeMux()
	mount.Handle("/git/r/", backend.Handler())
	return mount
}

// extractGitToken reads the presented credential (Basic password or Bearer).
func extractGitToken(r *http.Request) string {
	if bearer := r.Header.Get("Authorization"); strings.HasPrefix(bearer, "Bearer ") {
		return strings.TrimPrefix(bearer, "Bearer ")
	}
	if _, pass, ok := r.BasicAuth(); ok {
		return pass
	}
	return ""
}
