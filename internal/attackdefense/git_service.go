package attackdefense

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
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

// ProvisionStarter creates the bare repository and seeds the initial commit
// from the allowlisted starter files only: a fresh object database with
// independent history. No hidden refs, no private suite history, no Git
// alternates — the learner never receives a clone of the author project.
func (g *GitService) ProvisionStarter(ctx context.Context, assignment *PersonalAssignment, starter map[string][]byte) error {
	gitDir := g.RepoDir(assignment.RepoID)
	if _, err := gitInitBare(gitDir); err != nil {
		return err
	}
	if len(starter) == 0 {
		starter = map[string][]byte{"starter/message.txt": []byte("Welcome.\n")}
	}
	// Build the starter tree in a temporary work tree and push into the bare
	// repository with a fixed argv; the learner clone then has real history.
	work, err := os.MkdirTemp("", "actfb-starter-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	env := gitWorkEnv(work)
	run := func(args ...string) error {
		cmd := exec.Command("git", args...)
		cmd.Dir = work
		cmd.Env = env
		out, err := cmd.CombinedOutput()
		if err != nil {
			return fmt.Errorf("git %s: %s", args[0], strings.TrimSpace(string(out)))
		}
		return nil
	}
	if err := run("init", "--initial-branch=main", "."); err != nil {
		return err
	}
	paths := make([]string, 0, len(starter))
	for path := range starter {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	for _, path := range paths {
		full := filepath.Join(work, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(full), 0o700); err != nil {
			return err
		}
		if err := os.WriteFile(full, starter[path], 0o600); err != nil {
			return err
		}
	}
	if err := run("add", "."); err != nil {
		return err
	}
	if err := run("commit", "-m", "starter", "--allow-empty"); err != nil {
		return err
	}
	if err := run("remote", "add", "origin", gitDir); err != nil {
		return err
	}
	if err := run("push", "origin", "main"); err != nil {
		return err
	}
	// Record the starter head on the assignment.
	if out, err := exec.Command("git", "-C", work, "rev-parse", "HEAD").Output(); err == nil {
		_ = g.store.setPersonalHead(context.Background(), assignment.ID, strings.TrimSpace(string(out)))
	}
	return nil
}

// gitWorkEnv is the sanitized environment for starter provisioning.
func gitWorkEnv(work string) []string {
	return []string{
		"PATH=/usr/bin:/bin:/usr/local/bin",
		"HOME=" + work,
		"GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_CONFIG_SYSTEM=/dev/null",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_CONFIG_NOSYSTEM=1",
		"LC_ALL=C",
		"GIT_AUTHOR_NAME=actfb", "GIT_AUTHOR_EMAIL=actfb@localhost",
		"GIT_COMMITTER_NAME=actfb", "GIT_COMMITTER_EMAIL=actfb@localhost",
	}
}

// RepoDirExists verifies the bare repository directory exists for one repo id.
func (g *GitService) RepoDirExists(repoID string) error {
	info, err := os.Stat(g.RepoDir(repoID))
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return fmt.Errorf("attackdefense: repository %s is not a directory", repoID)
	}
	return nil
}
