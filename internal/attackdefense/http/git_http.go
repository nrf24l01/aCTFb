package http

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// GitSmartHTTP serves the Git Smart HTTP protocol (git-upload-pack and
// git-receive-pack) for personal A+D repositories. Every request is
// authenticated (Basic credentials carried the scoped token) and authorized
// per-repository before any Git process starts; pushes update the audit trail
// and NEVER dispatch builds, checks or scoring.
type GitSmartHTTP struct {
	root string
	// Authenticate extracts the caller identity from the request (Bearer or
	// Basic token) and returns "" when no credential is present.
	Authenticate func(r *http.Request) string
	// Authorize decides whether the caller may read (write=false) or push
	// (write=true) one repository id. token is the raw presented credential;
	// "" means anonymous and is denied for every repository.
	Authorize func(ctx context.Context, repoID string, token string, service string, write bool) error
	// OnPush fires after a successful ref update with the new head SHA.
	OnPush func(ctx context.Context, repoID string, head string) error
	// OnDispatchCheck is called by the git hook path if any were installed;
	// personal repositories install none. It exists to make accidental
	// dispatch observable in tests.
	OnDispatchCheck func(ctx context.Context, repoID string) error
}

// GitBackendOptions configures the backend.
type GitBackendOptions struct {
	RepoRoot        string
	Authenticate    func(r *http.Request) string
	Authorize       func(ctx context.Context, repoID string, token string, service string, write bool) error
	OnPush          func(ctx context.Context, repoID string, head string) error
	OnDispatchCheck func(ctx context.Context, repoID string) error
}

// NewGitSmartHTTP wires the backend.
func NewGitSmartHTTP(options GitBackendOptions) *GitSmartHTTP {
	return &GitSmartHTTP{
		root:            options.RepoRoot,
		Authenticate:    options.Authenticate,
		Authorize:       options.Authorize,
		OnPush:          options.OnPush,
		OnDispatchCheck: options.OnDispatchCheck,
	}
}

// Handler returns the http.Handler for route mounting.
func (g *GitSmartHTTP) Handler() http.Handler {
	return http.HandlerFunc(g.handle)
}

func (g *GitSmartHTTP) handle(w http.ResponseWriter, r *http.Request) {
	// Route shape: /git/r/{repoID}.git[/rest]. A clone with no trailing path
	// still resolves to the repository root.
	if !strings.HasPrefix(r.URL.Path, "/git/r/") {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/git/r/")
	if !strings.HasSuffix(path, ".git") && !strings.Contains(path, ".git/") {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	repoID := strings.SplitN(path, ".git", 2)[0]
	// Defense in depth: the repository id is an opaque `r-<token>` value.
	// Path traversal or metacharacters never reach filesystem joins below,
	// independent of the authorization callback.
	if !validRepoID(repoID) {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	rest := ""
	if idx := strings.Index(path, ".git/"); idx >= 0 {
		rest = path[idx+len(".git/"):]
	}

	ctx := r.Context()
	write := false
	service := ""
	// POST bodies arrive at {repo}.git/git-upload-pack; discovery at
	// {repo}.git/info/refs?service=...
	declaredService := r.URL.Query().Get("service")
	if declaredService == "" && (rest == "git-upload-pack" || rest == "git-receive-pack") {
		declaredService = rest
	}
	switch declaredService {
	case "git-receive-pack":
		service, write = "git-receive-pack", true
	case "git-upload-pack":
		service = "git-upload-pack"
	default:
		// Dumb HTTP access is denied: only the smart protocol is served.
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}

	if g.Authorize != nil {
		token := ""
		if g.Authenticate != nil {
			token = g.Authenticate(r)
		}
		if err := g.Authorize(ctx, repoID, token, service, write); err != nil {
			// Git clients expect a 401 to trigger the credential prompt for
			// missing credentials and 403 for insufficient scope.
			if strings.Contains(strings.ToLower(err.Error()), "revoked") {
				http.Error(w, "forbidden", http.StatusForbidden)
			} else {
				w.Header().Set("WWW-Authenticate", `Basic realm="actfb git"`)
				http.Error(w, "unauthorized", http.StatusUnauthorized)
			}
			return
		}
	}

	gitDir := filepath.Join(g.root, repoID+".git")
	if info, err := os.Stat(gitDir); err != nil || !info.IsDir() {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}

	fmt.Fprintln(os.Stderr, "GITHTTP: dispatch rest=", rest, "suffix:", strings.HasSuffix(rest, "info/refs"))
	switch {
	case service == "git-upload-pack" && strings.HasSuffix(rest, "info/refs"):
		fmt.Fprintln(os.Stderr, "GITHTTP: advertising upload-pack")
		g.advertise(w, gitDir, "upload-pack")
	case service == "git-receive-pack" && strings.HasSuffix(rest, "info/refs"):
		g.advertise(w, gitDir, "receive-pack")
	case rest == "git-upload-pack":
		g.pack(w, r, gitDir, "upload-pack", false)
	case rest == "git-receive-pack":
		g.pack(w, r, gitDir, "receive-pack", true)
	default:
		http.Error(w, "not found", http.StatusNotFound)
	}
}

// advertise streams the ref advertisement with the smart header.
func (g *GitSmartHTTP) advertise(w http.ResponseWriter, gitDir, service string) {
	w.Header().Set("Content-Type", fmt.Sprintf("application/x-git-%s-advertisement", service))
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	// "# service=..." packet with a computed length, then the ref list from
	// the real binary with a fixed argv.
	header := fmt.Sprintf("# service=git-%s\n", service)
	fmt.Fprintf(w, "%04x%s0000", len(header)+4, header)
	cmd := exec.Command("git", service, "--stateless-rpc", "--advertise-refs", gitDir)
	cmd.Stdout = w
	if err := cmd.Run(); err != nil {
		// The advertisement body is already committed; log through the
		// response trailer is impossible, so a truncated advertisement is the
		// observable failure. Nothing sensitive is printed.
		return
	}
}

// pack streams one stateless-rpc request/response cycle.
func (g *GitSmartHTTP) pack(w http.ResponseWriter, r *http.Request, gitDir, service string, receive bool) {
	var stderr strings.Builder
	cmd := exec.Command("git", service, "--stateless-rpc", gitDir)
	cmd.Stdin = r.Body
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		http.Error(w, "git error", http.StatusInternalServerError)
		return
	}
	if err := cmd.Start(); err != nil {
		http.Error(w, "git error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", fmt.Sprintf("application/x-git-%s-result", service))
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	buf := make([]byte, 32*1024)
	for {
		n, readErr := stdout.Read(buf)
		if n > 0 {
			if _, writeErr := w.Write(buf[:n]); writeErr != nil {
				break
			}
			if flusher != nil {
				flusher.Flush()
			}
		}
		if readErr != nil {
			break
		}
	}
	waitErr := cmd.Wait()
	if waitErr != nil {
		// The client already received partial output; a bounded diagnostic on
		// stderr keeps the failure diagnosable without leaking secrets.
		fmt.Fprintln(os.Stderr, "githttp:", service, "failed:", strings.TrimSpace(stderr.String()))
	}
	if receive && waitErr == nil && g.OnPush != nil {
		if head, ok := g.pushedHead(gitDir); ok {
			_ = g.OnPush(r.Context(), repoIDOf(gitDir), head)
		}
	}
}

// pushedHead reads refs/heads/main after a successful receive-pack.
func (g *GitSmartHTTP) pushedHead(gitDir string) (string, bool) {
	out, err := exec.Command("git", "--git-dir="+gitDir, "rev-parse", "refs/heads/main").Output()
	if err != nil {
		return "", false
	}
	sha := strings.TrimSpace(string(out))
	if len(sha) != 40 && len(sha) != 64 {
		return "", false
	}
	return sha, true
}

func repoIDOf(gitDir string) string {
	base := filepath.Base(gitDir)
	return strings.TrimSuffix(base, ".git")
}

// validRepoID restricts repository ids to the opaque stored shape so a
// crafted path can never traverse out of the repository root.
func validRepoID(repoID string) bool {
	if len(repoID) < 2 || len(repoID) > 128 {
		return false
	}
	for _, r := range repoID {
		if (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			continue
		}
		return false
	}
	return true
}
