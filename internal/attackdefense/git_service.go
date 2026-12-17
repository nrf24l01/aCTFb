package attackdefense

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
)

// GitService is the personal-repository Git backend the HTTP layer wires to
// the Smart HTTP transport. It authenticates presented tokens against the
// assignment scope, authorizes repository access per request and records the
// push audit event. Pushes dispatch NOTHING.
type GitService struct {
	store *Store
	root  string
}

// NewGitService wires the Git backend over the persistent repo root.
func NewGitService(store *Store, root string) *GitService {
	return &GitService{store: store, root: root}
}

// extractToken reads the presented credential: Bearer token or Basic password.
func extractToken(r *http.Request) string {
	if bearer := r.Header.Get("Authorization"); strings.HasPrefix(bearer, "Bearer ") {
		return strings.TrimPrefix(bearer, "Bearer ")
	}
	if _, pass, ok := r.BasicAuth(); ok {
		return pass
	}
	return ""
}

// Authorize implements the GitSmartHTTP authorization contract. Anonymous
// access is denied; token scope, expiry and assignment status are rechecked on
// every operation.
func (g *GitService) Authorize(ctx context.Context, repoID, token, _ string, write bool) error {
	if token == "" {
		return ErrUnauthorized
	}
	assignment, err := g.store.PersonalTokenAuth(ctx, token)
	if err != nil {
		// Token invalid/expired/revoked maps to forbidden; missing maps to
		// unauthorized so the client can prompt once.
		if err == ErrForbidden {
			return ErrForbidden
		}
		return ErrUnauthorized
	}
	if assignment.RepoID != repoID {
		// A valid token for another repository is forbidden, never a leak.
		return ErrForbidden
	}
	if write && assignment.Status != "ACTIVE" {
		return ErrForbidden
	}
	return nil
}

// OnPush records the new head after a successful ref update. It writes the
// audit event and updates the assignment — no build, run, score change or
// test dispatch follows.
func (g *GitService) OnPush(ctx context.Context, repoID, head string) error {
	if err := g.store.recordPersonalPush(ctx, repoID, head); err != nil {
		return err
	}
	return nil
}

// RepoDir resolves one opaque repository id to its bare directory.
func (g *GitService) RepoDir(repoID string) string {
	return filepath.Join(g.root, repoID+".git")
}

// EnsureRepository creates the bare repository for one assignment if needed.
func (g *GitService) EnsureRepository(ctx context.Context, assignment *PersonalAssignment) error {
	if _, err := gitInitBare(g.RepoDir(assignment.RepoID)); err != nil {
		return fmt.Errorf("attackdefense: init repository: %w", err)
	}
	return nil
}

var _ = context.Background

// Root returns the persistent repository root directory.
func (g *GitService) Root() string { return g.root }
