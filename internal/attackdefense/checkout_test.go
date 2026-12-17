package attackdefense

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// Critical review finding: materializeCheckout must produce the pinned tree
// from the bare repository — an archive failure must be an error, never an
// empty directory that the checker then scores.
func TestMaterializeCheckoutContainsPinnedTree(t *testing.T) {
	ctx := t.Context()
	repoDir := filepath.Join(t.TempDir(), "repo.git")
	if err := os.MkdirAll(repoDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := gitInitBare(repoDir); err != nil {
		t.Fatalf("init bare: %v", err)
	}
	files := map[string]string{
		"main.py":    "print('exploit')\n",
		"lib/hlp.sh": "#!/bin/sh\n",
	}
	head, err := commitTreeDirect(ctx, repoDir, files, "pinned work")
	if err != nil {
		t.Fatalf("commit: %v", err)
	}

	checkout, cleanup, err := materializeCheckout(ctx, repoDir, head)
	defer cleanup()
	if err != nil {
		t.Fatalf("materializeCheckout: %v", err)
	}

	// The pinned files must exist with exact contents.
	for path, want := range files {
		data, readErr := os.ReadFile(filepath.Join(checkout, filepath.FromSlash(path)))
		if readErr != nil {
			t.Fatalf("pinned file %s missing from checkout: %v", path, readErr)
		}
		if string(data) != want {
			t.Fatalf("file %s = %q, want %q", path, string(data), want)
		}
	}
	// No .git internals in the checkout.
	if _, err := os.Stat(filepath.Join(checkout, ".git")); !os.IsNotExist(err) {
		t.Fatal("checkout contains .git internals")
	}
}

// An archive failure (invalid sha, empty repository) must be an error — the
// executor must never score an empty tree.
func TestMaterializeCheckoutFailsLoudly(t *testing.T) {
	ctx := t.Context()
	repoDir := filepath.Join(t.TempDir(), "empty.git")
	if err := os.MkdirAll(repoDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := gitInitBare(repoDir); err != nil {
		t.Fatalf("init bare: %v", err)
	}

	// Valid-sha archive against an empty repository fails.
	if _, cleanup, err := materializeCheckout(ctx, repoDir, strings.Repeat("ab", 20)); err == nil {
		cleanup()
		t.Fatal("archive from empty repository succeeded")
	} else {
		cleanup()
	}

	// Invalid sha is refused before git runs.
	if _, cleanup, err := materializeCheckout(ctx, repoDir, "not-a-sha"); err == nil {
		cleanup()
		t.Fatal("invalid sha accepted")
	} else {
		cleanup()
	}
}

// commitTreeDirect writes files into a bare repository via git plumbing and
// returns the commit sha (no work tree, no hooks, sanitized env).
func commitTreeDirect(ctx context.Context, repoDir string, files map[string]string, note string) (string, error) {
	env := gitSanitizedEnv()
	index := filepath.Join(repoDir, "actfb-index")
	defer os.Remove(index)
	indexEnv := append(env, "GIT_INDEX_FILE="+index)

	runWith := func(envSlice []string, stdin []byte, args ...string) (string, error) {
		cmd := exec.Command("git", args...)
		cmd.Dir = repoDir
		cmd.Env = envSlice
		if stdin != nil {
			cmd.Stdin = strings.NewReader(content(stdin))
		}
		var stderr strings.Builder
		cmd.Stderr = &stderr
		out, err := cmd.Output()
		if err != nil {
			return "", fmt.Errorf("git %s: %w: %s", strings.Join(args, " "), err, strings.TrimSpace(stderr.String()))
		}
		return strings.TrimSpace(string(out)), nil
	}

	paths := make([]string, 0, len(files))
	for path := range files {
		paths = append(paths, path)
	}
	// deterministic order
	for i := 0; i < len(paths); i++ {
		for j := i + 1; j < len(paths); j++ {
			if paths[j] < paths[i] {
				paths[i], paths[j] = paths[j], paths[i]
			}
		}
	}
	for _, path := range paths {
		contentBytes := []byte(files[path])
		hash, err := runWith(env, contentBytes, "hash-object", "-w", "--stdin")
		if err != nil {
			return "", err
		}
		mode := "100644"
		if strings.HasSuffix(path, ".sh") {
			mode = "100755"
		}
		if _, err := runWith(indexEnv, nil, "update-index", "--add", "--cacheinfo", mode+","+hash+","+path); err != nil {
			return "", err
		}
	}
	tree, err := runWith(indexEnv, nil, "write-tree")
	if err != nil {
		return "", err
	}
	commitEnv := append(env,
		"GIT_AUTHOR_NAME=actfb", "GIT_AUTHOR_EMAIL=actfb@localhost",
		"GIT_COMMITTER_NAME=actfb", "GIT_COMMITTER_EMAIL=actfb@localhost",
	)
	commit, err := runWith(commitEnv, nil, "commit-tree", tree, "-m", note)
	if err != nil {
		return "", err
	}
	if _, err := runWith(env, nil, "update-ref", "refs/heads/main", commit); err != nil {
		return "", err
	}
	return commit, nil
}

// content is a tiny helper for the stdin reader above.
func content(b []byte) string { return string(b) }
