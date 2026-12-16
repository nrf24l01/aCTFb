package project

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// newTestGitRepo creates a temporary bare repository root for one test.
func newTestGitRepo(t *testing.T) (*RepoStore, string) {
	t.Helper()
	root := t.TempDir()
	store, err := NewRepoStore(root)
	if err != nil {
		t.Fatalf("NewRepoStore: %v", err)
	}
	return store, root
}

func gitVersion(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git binary not available")
	}
}

func TestRepoStoreCommitAndReadTree(t *testing.T) {
	gitVersion(t)
	store, _ := newTestGitRepo(t)
	ctx := t.Context()

	if err := store.Init("p1"); err != nil {
		t.Fatalf("Init: %v", err)
	}

	// First commit with two files, one executable.
	head, err := store.CommitTree(ctx, "p1", CommitInput{
		Note: "initial",
		Files: []CommitFile{
			{Path: "description.md", Mode: "100644", Content: []byte("# Welcome\n")},
			{Path: "run.sh", Mode: "100755", Content: []byte("#!/bin/sh\necho hi\n")},
			{Path: "blob.bin", Mode: "100644", Content: []byte{0x00, 0x01, 0xFF}},
		},
	})
	if err != nil {
		t.Fatalf("CommitTree: %v", err)
	}
	if len(head) != 40 {
		t.Fatalf("head = %q, want 40-hex sha", head)
	}

	tree, err := store.ReadTree(ctx, "p1", head)
	if err != nil {
		t.Fatalf("ReadTree: %v", err)
	}
	if len(tree) != 3 {
		t.Fatalf("tree size = %d, want 3", len(tree))
	}
	if got := string(tree["description.md"].Content); got != "# Welcome\n" {
		t.Fatalf("description.md content = %q", got)
	}
	if tree["run.sh"].Mode != "100755" {
		t.Fatalf("run.sh mode = %s, want 100755", tree["run.sh"].Mode)
	}
	if len(tree["blob.bin"].Content) != 3 || tree["blob.bin"].Content[2] != 0xFF {
		t.Fatalf("binary bytes not preserved: %v", tree["blob.bin"].Content)
	}
}

func TestRepoStoreExpectedOldRefCAS(t *testing.T) {
	gitVersion(t)
	store, _ := newTestGitRepo(t)
	ctx := t.Context()

	if err := store.Init("p1"); err != nil {
		t.Fatalf("Init: %v", err)
	}
	first, err := store.CommitTree(ctx, "p1", CommitInput{Note: "c1", Files: []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("A")},
	}})
	if err != nil {
		t.Fatalf("commit 1: %v", err)
	}

	// CAS against the exact expected old head succeeds.
	second, err := store.CommitTreeCAS(ctx, "p1", first, CommitInput{Note: "c2", Files: []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("B")},
	}})
	if err != nil {
		t.Fatalf("cas commit: %v", err)
	}
	if second == first {
		t.Fatal("second commit equals first")
	}

	// CAS against a stale head fails.
	if _, err := store.CommitTreeCAS(ctx, "p1", first, CommitInput{Note: "c3", Files: []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("C")},
	}}); err == nil {
		t.Fatal("stale CAS unexpectedly succeeded")
	} else if !IsConflict(err) {
		t.Fatalf("stale CAS error = %v, want conflict", err)
	}
}

func TestRepoStoreHistoryAndHead(t *testing.T) {
	gitVersion(t)
	store, _ := newTestGitRepo(t)
	ctx := t.Context()

	if err := store.Init("p1"); err != nil {
		t.Fatalf("Init: %v", err)
	}
	for _, note := range []string{"one", "two", "three"} {
		if _, err := store.CommitTree(ctx, "p1", CommitInput{Note: note, Files: []CommitFile{
			{Path: "log.txt", Mode: "100644", Content: []byte(note)},
		}}); err != nil {
			t.Fatalf("commit %s: %v", note, err)
		}
	}
	commits, err := store.History(ctx, "p1", 10)
	if err != nil {
		t.Fatalf("History: %v", err)
	}
	if len(commits) != 3 {
		t.Fatalf("history len = %d, want 3", len(commits))
	}
	// Newest first.
	if commits[0].Note != "three" {
		t.Fatalf("newest commit note = %q", commits[0].Note)
	}

	head, err := store.Head(ctx, "p1")
	if err != nil {
		t.Fatalf("Head: %v", err)
	}
	if head != commits[0].SHA {
		t.Fatalf("head %q != newest history sha %q", head, commits[0].SHA)
	}
}

func TestRepoStoreSkipsEmptyCommit(t *testing.T) {
	gitVersion(t)
	store, _ := newTestGitRepo(t)
	ctx := t.Context()

	if err := store.Init("p1"); err != nil {
		t.Fatalf("Init: %v", err)
	}
	first, err := store.CommitTree(ctx, "p1", CommitInput{Note: "c1", Files: []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("A")},
	}})
	if err != nil {
		t.Fatalf("commit 1: %v", err)
	}
	// Same content, no changes → skip empty commit: head unchanged.
	head, err := store.CommitTreeCAS(ctx, "p1", first, CommitInput{Note: "no-op", Files: []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("A")},
	}})
	if err != nil {
		t.Fatalf("empty commit: %v", err)
	}
	if head != first {
		t.Fatalf("empty commit changed head: %q -> %q", first, head)
	}
}

func TestRepoStoreDeletePath(t *testing.T) {
	gitVersion(t)
	store, _ := newTestGitRepo(t)
	ctx := t.Context()

	if err := store.Init("p1"); err != nil {
		t.Fatalf("Init: %v", err)
	}
	first, err := store.CommitTree(ctx, "p1", CommitInput{Note: "c1", Files: []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("A")},
		{Path: "b.txt", Mode: "100644", Content: []byte("B")},
	}})
	if err != nil {
		t.Fatalf("commit 1: %v", err)
	}
	head, err := store.CommitTreeCAS(ctx, "p1", first, CommitInput{
		Note:    "delete a",
		Deletes: []string{"a.txt"},
	})
	if err != nil {
		t.Fatalf("delete commit: %v", err)
	}
	tree, err := store.ReadTree(ctx, "p1", head)
	if err != nil {
		t.Fatalf("ReadTree: %v", err)
	}
	if _, ok := tree["a.txt"]; ok {
		t.Fatal("a.txt still present after delete")
	}
	if _, ok := tree["b.txt"]; !ok {
		t.Fatal("b.txt lost on delete commit")
	}
}

func TestRepoStoreSanitizedEnvironment(t *testing.T) {
	gitVersion(t)
	store, _ := newTestGitRepo(t)
	ctx := t.Context()

	// Poison the environment; the store must not inherit credentials or hooks.
	t.Setenv("GIT_CONFIG_GLOBAL", "/tmp/opencode/evil-gitconfig")
	t.Setenv("GIT_CONFIG_SYSTEM", "/tmp/opencode/evil-gitconfig")
	t.Setenv("GIT_TERMINAL_PROMPT", "1")

	if err := store.Init("p1"); err != nil {
		t.Fatalf("Init: %v", err)
	}
	if _, err := store.CommitTree(ctx, "p1", CommitInput{Note: "c1", Files: []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("A")},
	}}); err != nil {
		t.Fatalf("commit under poisoned env: %v", err)
	}
	// Hooks directory must be disabled for receive/push safety.
	gitDir := filepath.Join(store.Root(), "p1")
	if _, err := os.Stat(filepath.Join(gitDir, "hooks", "pre-receive")); !os.IsNotExist(err) {
		// pre-receive must not exist as an executable hook file.
		if err == nil {
			data, _ := os.ReadFile(filepath.Join(gitDir, "hooks", "pre-receive"))
			if strings.TrimSpace(string(data)) != "" {
				t.Fatal("pre-receive hook unexpectedly present")
			}
		}
	}
}
