package attackdefense

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestDebugArchiveContents(t *testing.T) {
	root := t.TempDir()
	store, err := NewStore(nil)
	_ = store
	_ = err
	git := NewGitService(nil, root)
	repoID := "r-debug"
	if err := git.EnsureRepository(context.Background(), &PersonalAssignment{RepoID: repoID}); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	repoDir := git.RepoDir(repoID)
	head, err := commitTreeDirect(context.Background(), repoDir, map[string]string{"main.py": "print('exploit')\n"}, "work")
	if err != nil {
		t.Fatalf("commit: %v", err)
	}
	checkout, cleanup, err := materializeCheckout(context.Background(), repoDir, head)
	defer cleanup()
	if err != nil {
		t.Fatalf("materialize: %v", err)
	}
	entries, _ := os.ReadDir(checkout)
	names := []string{}
	for _, e := range entries {
		names = append(names, e.Name())
	}
	t.Logf("checkout=%s entries=%v", checkout, names)
	if _, err := os.Stat(filepath.Join(checkout, "main.py")); err != nil {
		t.Fatalf("main.py missing: %v", err)
	}
}
