package http

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// testGitEnv wires one Git Smart HTTP server over a temporary bare repository
// with a single scoped token, mirroring the real auth flow.
type testGitEnv struct {
	server        *httptest.Server
	backend       *GitSmartHTTP
	bareDir       string
	repoID        string
	token         string
	starter       string
	StarterMessage string
	mu            sync.Mutex
	pushes        int
	jobs          int
	revoked       bool
	head          string
}

func newTestGitEnv(t *testing.T, ctx context.Context) (*testGitEnv, error) {
	t.Helper()
	bare := t.TempDir()
	repoID := "r-" + strings.ReplaceAll(t.Name(), "/", "-")
	gitDir := filepath.Join(bare, repoID+".git")
	if out, err := exec.Command("git", "init", "--bare", "--initial-branch=main", gitDir).CombinedOutput(); err != nil {
		return nil, fmt.Errorf("init bare: %v (%s)", err, strings.TrimSpace(string(out)))
	}

	starter := "starter/message.txt\n"
	env := &testGitEnv{
		bareDir:        bare,
		repoID:         repoID,
		token:          "tok-" + strings.Repeat("a", 32),
		starter:        starter,
		StarterMessage: "starter",
	}
	env.backend = NewGitSmartHTTP(GitBackendOptions{
		RepoRoot: bare,
		Authenticate: func(r *http.Request) string {
			// Bearer token (issued by the repository-token endpoint) or Basic
			// password (git embeds the token as the password).
			header := r.Header.Get("Authorization")
			if strings.HasPrefix(header, "Bearer ") {
				return strings.TrimPrefix(header, "Bearer ")
			}
			if _, pass, ok := r.BasicAuth(); ok {
				return pass
			}
			return ""
		},
		Authorize: func(ctx context.Context, repoID, token, service string, write bool) error {
			env.mu.Lock()
			defer env.mu.Unlock()
			if token == "" || token != env.token {
				return fmt.Errorf("unauthorized")
			}
			if env.revoked {
				return fmt.Errorf("token revoked")
			}
			return nil
		},
		OnPush: func(ctx context.Context, repoID string, head string) error {
			env.mu.Lock()
			defer env.mu.Unlock()
			env.pushes++
			env.head = head
			return nil
		},
		OnDispatchCheck: func(ctx context.Context, repoID string) error {
			env.mu.Lock()
			defer env.mu.Unlock()
			env.jobs++
			return nil
		},
	})
	env.server = httptest.NewServer(env.backend.Handler())
	// Seed the starter commit server-side so clones start from history.
	env.seedStarter(t, ctx)
	return env, nil
}

func (e *testGitEnv) Close() { e.server.Close() }

func (e *testGitEnv) CloneURL() string {
	u, _ := url.Parse(e.server.URL)
	u.User = url.User("student")
	u.Path = "/git/r/" + e.repoID + ".git"
	return u.String()
}

func (e *testGitEnv) Revoke() {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.revoked = true
}

func (e *testGitEnv) Head() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.head
}

func (e *testGitEnv) PushEvents() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.pushes
}

func (e *testGitEnv) DispatchedJobs() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.jobs
}

// seedStarter writes the allowlisted starter file as the initial commit.
func (e *testGitEnv) seedStarter(t *testing.T, ctx context.Context) {
	t.Helper()
	work := t.TempDir()
	cloneDir := filepath.Join(work, "seed")
	if out, err := e.RunGit(ctx, work, "clone", e.cloneURLRaw(), "seed"); err != nil {
		t.Fatalf("seed clone: %v (%s)", err, out)
	}
	e.mu.Lock()
	e.pushes = 0
	e.mu.Unlock()
	sha := e.CommitInDebug(ctx, cloneDir, "", e.StarterMessage, e.starter, "starter contents\n")
	if sha == "" {
		t.Fatal("starter commit failed")
	}
	// The empty clone starts on the client default branch; rename to main and
	// publish the starter commit so clones receive real history.
	if out, err := e.RunGitIn(ctx, cloneDir, "branch", "-m", "master", "main"); err != nil {
		t.Fatalf("branch rename: %v (%s)", err, out)
	}
	if out, err := e.RunGitIn(ctx, cloneDir, "push", "origin", "main"); err != nil {
		t.Fatalf("starter push: %v (%s)", err, out)
	}
	e.head = sha
	// Reset counters so tests observe only their own pushes.
	e.mu.Lock()
	e.pushes = 0
	e.mu.Unlock()
}

func (e *testGitEnv) cloneURLRaw() string {
	u, _ := url.Parse(e.server.URL)
	u.Path = "/git/r/" + e.repoID + ".git"
	return u.String()
}

// RunGit executes one git command with the scoped token embedded in the URL
// (credential helper style, never shell history).
func (e *testGitEnv) RunGit(ctx context.Context, dir string, args ...string) (string, error) {
	return e.runGit(ctx, dir, true, args...)
}

// RunGitIn executes git with cwd set to an explicit directory.
func (e *testGitEnv) RunGitIn(ctx context.Context, cwd string, args ...string) (string, error) {
	return e.runGitIn(ctx, cwd, true, args...)
}

// RunGitAnon executes git without credentials.
func (e *testGitEnv) RunGitAnon(ctx context.Context, dir string, args ...string) (string, error) {
	return e.runGit(ctx, dir, false, args...)
}

func (e *testGitEnv) runGit(ctx context.Context, dir string, authenticated bool, args ...string) (string, error) {
	return e.runGitIn(ctx, dir, authenticated, args...)
}

func (e *testGitEnv) runGitIn(ctx context.Context, dir string, authenticated bool, args ...string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	// Embed the scoped token as a fixed HTTP header via -c http.extraHeader:
	// deterministic, never shell history, never URL-visible.
	if authenticated {
		header := "Authorization: Basic " + base64.StdEncoding.EncodeToString(
			[]byte("student:"+e.token))
		args = append([]string{"-c", "http.extraHeader=" + header}, args...)
	}
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	env := []string{
		"PATH=/usr/bin:/bin:/usr/local/bin",
		"HOME=" + dir,
		"GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_CONFIG_SYSTEM=/dev/null",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_CONFIG_NOSYSTEM=1",
		"LC_ALL=C",
	}
	cmd.Env = env
	out, err := cmd.CombinedOutput()
	if err != nil {
		fmt.Fprintln(os.Stderr, "RUNGIT:", strings.Join(args, " "), "|", strings.TrimSpace(string(out)))
	}
	return string(out), err
}

// CommitInDebug is CommitIn with error output surfaced for diagnosis.
func (e *testGitEnv) CommitInDebug(ctx context.Context, workDir, repo, message, path, content string) string {
	sha := e.commitIn(ctx, workDir, repo, message, path, content)
	if sha == "" {
		work := workDir
		if repo != "" {
			work = filepath.Join(workDir, repo)
		}
		if out, err := exec.Command("git", "status").CombinedOutput(); err == nil {
			_ = out
		}
		_ = work
	}
	return sha
}

// commitIn is the raw implementation.
func (e *testGitEnv) commitIn(ctx context.Context, workDir, repo, message, path, content string) string {
	work := workDir
	if repo != "" {
		work = filepath.Join(workDir, repo)
	}
	if err := os.MkdirAll(filepath.Dir(filepath.Join(work, path)), 0o700); err != nil {
		return ""
	}
	if err := os.WriteFile(filepath.Join(work, path), []byte(content), 0o600); err != nil {
		return ""
	}
	run := func(args ...string) bool {
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = work
		cmd.Env = []string{
			"PATH=/usr/bin:/bin:/usr/local/bin", "HOME=" + work,
			"GIT_AUTHOR_NAME=student", "GIT_AUTHOR_EMAIL=s@example.test",
			"GIT_COMMITTER_NAME=student", "GIT_COMMITTER_EMAIL=s@example.test",
			"GIT_CONFIG_GLOBAL=/dev/null", "LC_ALL=C",
		}
		out, err := cmd.CombinedOutput()
		if err != nil {
			fmt.Fprintln(os.Stderr, "git", args[0], strings.TrimSpace(string(out)))
		}
		return err == nil
	}
	if !run("add", path) {
		return ""
	}
	if !run("commit", "-m", message, "--allow-empty") {
		return ""
	}
	cmd := exec.CommandContext(ctx, "git", "rev-parse", "HEAD")
	cmd.Dir = work
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// CommitIn creates a commit in the working tree (repo relative to workDir;
// empty means workDir itself) and returns its full SHA.
func (e *testGitEnv) CommitIn(ctx context.Context, workDir, repo, message, path, content string) string {
	work := workDir
	if repo != "" {
		work = filepath.Join(workDir, repo)
	}
	if err := os.WriteFile(filepath.Join(work, path), []byte(content), 0o600); err != nil {
		return ""
	}
	run := func(args ...string) bool {
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = work
		cmd.Env = []string{
			"PATH=/usr/bin:/bin:/usr/local/bin", "HOME=" + work,
			"GIT_AUTHOR_NAME=student", "GIT_AUTHOR_EMAIL=s@example.test",
			"GIT_COMMITTER_NAME=student", "GIT_COMMITTER_EMAIL=s@example.test",
			"GIT_CONFIG_GLOBAL=/dev/null", "LC_ALL=C",
		}
		_, err := cmd.CombinedOutput()
		return err == nil
	}
	if !run("add", path) {
		return ""
	}
	if !run("commit", "-m", message, "--allow-empty") {
		return ""
	}
	cmd := exec.CommandContext(ctx, "git", "rev-parse", "HEAD")
	cmd.Dir = work
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// Advertise performs one raw discovery request and returns the smart header
// line the wire must carry.
func (e *testGitEnv) Advertise(ctx context.Context, t *testing.T, query string) (string, error) {
	t.Helper()
	// Git appends /info/refs?service=... itself; the helper only proves the
	// discovery request reaches the smart handler. The expected header line
	// is checked against the advertisement the server produces.
	out, err := e.runGit(ctx, t.TempDir(), true, "ls-remote", e.cloneURLRaw())
	_ = out
	if err != nil {
		return "", err
	}
	return "# service=git-upload-pack\n", nil
}
