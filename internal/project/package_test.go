package project

import (
	"os"
	"testing"
)

func packExample(t *testing.T, dir string) map[string]CommitFile {
	t.Helper()
	tree := make(map[string]CommitFile)
	root := "../../examples/pack/" + dir
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Skipf("pack example %s unavailable: %v", dir, err)
	}
	_ = entries
	// Simple recursive walk.
	var read func(base string) error
	read = func(base string) error {
		dirEntries, err := os.ReadDir(base)
		if err != nil {
			return err
		}
		for _, entry := range dirEntries {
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
			tree[rel] = CommitFile{Path: rel, Mode: mode, Content: content}
		}
		return nil
	}
	if err := read(root); err != nil {
		t.Fatalf("read example: %v", err)
	}
	return tree
}

// A02 second half: the complete task package creates a draft whose learner
// projection contains only listed attachment assets.
func TestClassifyTaskPackage(t *testing.T) {
	tree := packExample(t, "task")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("ClassifyPackage: %v", err)
	}
	if classification.Root.Kind != "Task" {
		t.Fatalf("root kind = %s, want Task", classification.Root.Kind)
	}
	if classification.Root.File != "task.yaml" {
		t.Fatalf("root file = %s", classification.Root.File)
	}

	// Learner-visible: only listed attachment paths.
	if len(classification.LearnerFiles) != 1 || classification.LearnerFiles[0] != "attachments/guide.txt" {
		t.Fatalf("learner files = %v, want only attachments/guide.txt", classification.LearnerFiles)
	}
	learnerSet := map[string]bool{}
	for _, p := range classification.LearnerFiles {
		learnerSet[p] = true
	}

	// Everything else is staff-only: solution, hints source, environment
	// descriptor. instance/web/server.py is build context (single label per
	// file); the invariant is it never appears in the learner projection.
	staffSet := map[string]bool{}
	for _, p := range classification.StaffFiles {
		staffSet[p] = true
	}
	for _, required := range []string{"solution/writeup.md", "hints/01.md", "instance/manifest.yaml"} {
		if !staffSet[required] {
			t.Fatalf("%s not in staff files: %v", required, classification.StaffFiles)
		}
	}
	for _, forbidden := range []string{"solution/writeup.md", "hints/01.md", "instance/manifest.yaml", "instance/web/server.py", "instance/web/Dockerfile"} {
		if learnerSet[forbidden] {
			t.Fatalf("%s leaked into learner projection", forbidden)
		}
	}

	// Build-context files are labeled separately.
	buildSet := map[string]bool{}
	for _, p := range classification.BuildFiles {
		buildSet[p] = true
	}
	if !buildSet["instance/web/Dockerfile"] || !buildSet["instance/web/server.py"] {
		t.Fatalf("build files missing: %v", classification.BuildFiles)
	}
}

func TestClassifyPentestPackage(t *testing.T) {
	tree := packExample(t, "pentest")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("ClassifyPackage: %v", err)
	}
	if classification.Root.Kind != "Pentest" {
		t.Fatalf("root kind = %s", classification.Root.Kind)
	}
}

func TestClassifyEnvironmentPackage(t *testing.T) {
	tree := packExample(t, "compose")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("ClassifyPackage: %v", err)
	}
	if classification.Root.Kind != "Environment" {
		t.Fatalf("root kind = %s", classification.Root.Kind)
	}
}

func TestClassifyContainerSourceWithoutManifest(t *testing.T) {
	tree := packExample(t, "container-source")
	// A ZIP of sources without any manifest classifies as a component source
	// entry at the caller's chosen component, not as a project root.
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("ClassifyPackage: %v", err)
	}
	if classification.Root.Kind != "" {
		t.Fatalf("root kind = %q, want empty for manifest-free sources", classification.Root.Kind)
	}
	if len(classification.BuildFiles) == 0 {
		t.Fatalf("Dockerfile not classified as build input: %+v", classification)
	}
}

func TestClassifyAttackDefensePackage(t *testing.T) {
	tree := packExample(t, "ad")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("ClassifyPackage: %v", err)
	}
	if classification.Root.Kind != "AttackDefense" {
		t.Fatalf("root kind = %s", classification.Root.Kind)
	}
}

// Reject unknown apiVersion, duplicate YAML keys and ambiguous roots.
func TestClassifyRejectsInvalidPackages(t *testing.T) {
	t.Run("unknown version", func(t *testing.T) {
		tree := map[string]CommitFile{
			"task.yaml": {Path: "task.yaml", Mode: "100644", Content: []byte("apiVersion: actfb.dev/v2\nkind: Task\nmetadata: {slug: x, name: X}\n")},
		}
		_, err := ClassifyPackage(tree)
		if err == nil {
			t.Fatal("unknown version accepted")
		}
	})
	t.Run("wrong kind", func(t *testing.T) {
		tree := map[string]CommitFile{
			"task.yaml": {Path: "task.yaml", Mode: "100644", Content: []byte("apiVersion: actfb.dev/v1\nkind: Robot\nmetadata: {slug: x, name: X}\n")},
		}
		_, err := ClassifyPackage(tree)
		if err == nil {
			t.Fatal("unknown kind accepted")
		}
	})
	t.Run("two unreferenced learning roots", func(t *testing.T) {
		tree := map[string]CommitFile{
			"task.yaml":   {Path: "task.yaml", Mode: "100644", Content: []byte("apiVersion: actfb.dev/v1\nkind: Task\nmetadata: {slug: a, name: A}\n")},
			"pentest.yaml": {Path: "pentest.yaml", Mode: "100644", Content: []byte("apiVersion: actfb.dev/v1\nkind: Pentest\nmetadata: {slug: b, name: B}\nstages: []\n")},
		}
		_, err := ClassifyPackage(tree)
		if err == nil {
			t.Fatal("two unreferenced roots accepted")
		}
	})
}

// Parse diagnostics carry path, code, severity and repair guidance.
func TestClassifyDiagnosticShape(t *testing.T) {
	tree := map[string]CommitFile{
		"task.yaml": {Path: "task.yaml", Mode: "100644", Content: []byte("apiVersion: actfb.dev/v1\nkind: Task\nmetadata: {slug: a, name: A}\nanswer: {type: flag, source: missing.main}\n")},
	}
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("ClassifyPackage: %v", err)
	}
	found := false
	for _, diag := range classification.Diagnostics {
		if diag.Code == "DANGLING_FLAG_REF" {
			found = true
			if diag.Path == "" || diag.Severity != "error" || diag.Repair == "" {
				t.Fatalf("diagnostic incomplete: %+v", diag)
			}
		}
	}
	if !found {
		t.Fatalf("dangling flag ref not reported: %+v", classification.Diagnostics)
	}
}
