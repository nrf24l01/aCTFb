package pkgcompose

import (
	"os"
	"testing"

	"github.com/nrf24l01/actfb/internal/project"
)

func packTree(t *testing.T, dir string) map[string]project.CommitFile {
	t.Helper()
	tree := make(map[string]project.CommitFile)
	root := "../../examples/pack/" + dir
	var read func(base string) error
	read = func(base string) error {
		entries, err := os.ReadDir(base)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			full := base + "/" + entry.Name()
			if entry.IsDir() {
				if err := read(full); err != nil {
					return err
				}
				continue
			}
			content, readErr := os.ReadFile(full)
			if readErr != nil {
				return readErr
			}
			mode := "100644"
			if info, statErr := entry.Info(); statErr == nil && info.Mode()&0o100 != 0 {
				mode = "100755"
			}
			rel := full[len(root)+1:]
			tree[rel] = project.CommitFile{Path: rel, Mode: mode, Content: content}
		}
		return nil
	}
	if err := read(root); err != nil {
		t.Skipf("pack example %s unavailable: %v", dir, err)
	}
	return tree
}
