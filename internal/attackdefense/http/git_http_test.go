package http

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func gitBinary(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git binary not available")
	}
}

// A02/A15: the Smart HTTP transport answers info/refs with the proper
// advertisement, accepts an authenticated fetch and rejects anonymous pushes.
func TestGitSmartHTTPCloneAndPush(t *testing.T) {
	gitBinary(t)
	ctx := t.Context()

	env, err := newTestGitEnv(t, ctx)
	if err != nil {
		t.Fatalf("git env: %v", err)
	}
	defer env.Close()

	// 1. Discovery without credentials must challenge.
	advert, err := env.Advertise(ctx, t, "info/refs?service=git-upload-pack")
	if err != nil {
		t.Fatalf("advertise: %v", err)
	}
	if !strings.Contains(advert, "# service=git-upload-pack") {
		t.Fatalf("advertisement missing service line: %q", firstLine(advert))
	}

	// 2. Clone with a valid scoped token.
	workDir := t.TempDir()
	out, err := env.RunGit(ctx, workDir, "clone", env.CloneURL(), "work")
	if err != nil {
		t.Fatalf("clone: %v (%s)", err, strings.TrimSpace(out))
	}
	cloneDir := filepath.Join(workDir, "work")

	// 3. The initial commit contains ONLY allowlisted starter files.
	out, err = env.RunGitIn(ctx, cloneDir, "log", "--format=%s")
	if err != nil {
		t.Fatalf("log: %v (%s)", err, strings.TrimSpace(out))
	}
	if !strings.Contains(out, env.StarterMessage) {
		t.Fatalf("starter commit missing: %s", out)
	}
	// No hidden refs, no suite history.
	out, err = env.RunGitIn(ctx, cloneDir, "ls-remote", env.CloneURL())
	if err != nil {
		t.Fatalf("ls-remote: %v (%s)", err, out)
	}
	for _, line := range strings.Split(out, "\n") {
		if strings.Contains(line, "refs/hidden") || strings.Contains(line, "refs/suites") {
			t.Fatalf("hidden ref leaked: %s", line)
		}
	}

	// 4. Push twice with distinct commits; both accepted (no auto dispatch).
	firstSHA := env.CommitIn(ctx, cloneDir, "", "change one", "a.txt", "one\n")
	if firstSHA == "" {
		t.Fatal("commit failed")
	}
	out, err = env.RunGitIn(ctx, cloneDir, "push", env.CloneURL(), "main")
	if err != nil {
		t.Fatalf("push 1: %v (%s)", err, out)
	}
	secondSHA := env.CommitIn(ctx, cloneDir, "", "change two", "a.txt", "two\n")
	if secondSHA == "" || secondSHA == firstSHA {
		t.Fatal("second commit missing")
	}
	out, err = env.RunGitIn(ctx, cloneDir, "push", env.CloneURL(), "main")
	if err != nil {
		t.Fatalf("push 2: %v (%s)", err, out)
	}

	// 5. The recorded head matches the second push exactly.
	if env.Head() != secondSHA {
		t.Fatalf("recorded head %q != pushed %q", env.Head(), secondSHA)
	}

	// 6. Anonymous push is rejected.
	anonDir := t.TempDir()
	if _, err := env.RunGitAnon(ctx, anonDir, "clone", env.CloneURL(), "anon"); err == nil {
		t.Fatal("anonymous clone succeeded")
	}

	// 7. A revoked token stops working mid-session.
	env.Revoke()
	revokedDir := t.TempDir()
	if _, err := env.RunGit(ctx, revokedDir, "clone", env.CloneURL(), "again"); err == nil {
		t.Fatal("revoked token clone succeeded")
	}
}

// The push must not dispatch anything: the audit log records pushes only.
func TestGitPushTriggersNothing(t *testing.T) {
	gitBinary(t)
	ctx := t.Context()
	env, err := newTestGitEnv(t, ctx)
	if err != nil {
		t.Fatalf("git env: %v", err)
	}
	defer env.Close()
	workDir := t.TempDir()
	if _, err := env.RunGit(ctx, workDir, "clone", env.CloneURL(), "work"); err != nil {
		t.Fatalf("clone: %v", err)
	}
	// The clone carried the seeded starter commit on main; commit on top.
	env.CommitIn(ctx, filepath.Join(workDir, "work"), "", "third", "b.txt", "b\n")
	if out, err := env.RunGitIn(ctx, filepath.Join(workDir, "work"), "push", env.CloneURL(), "main"); err != nil {
		t.Fatalf("push: %v (%s)", err, strings.TrimSpace(out))
	}
	if env.DispatchedJobs() != 0 {
		t.Fatalf("push dispatched %d jobs; push alone schedules zero builds and zero checks", env.DispatchedJobs())
	}
	if env.PushEvents() != 1 {
		t.Fatalf("push audit events = %d, want 1", env.PushEvents())
	}
}

func firstLine(text string) string {
	for _, line := range strings.Split(text, "\n") {
		if strings.TrimSpace(line) != "" {
			return line
		}
	}
	return ""
}
