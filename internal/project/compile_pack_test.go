package project

import (
	"os"
	"strings"
	"testing"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/pkgcompose"
)

// packTree reads one pack example directory into a CommitFile tree.
func packTree(t *testing.T, dir string) map[string]CommitFile {
	t.Helper()
	tree := make(map[string]CommitFile)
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
			tree[rel] = CommitFile{Path: rel, Mode: mode, Content: content}
		}
		return nil
	}
	if err := read(root); err != nil {
		t.Skipf("pack example %s unavailable: %v", dir, err)
	}
	return tree
}

// The pack's task example compiles into a valid native DeploymentTemplate
// manifest: the environment descriptor's component becomes a native node with
// the pack's exact resources, endpoints and flag references.
func TestCompileEnvironmentFromPackTask(t *testing.T) {
	tree := packTree(t, "task")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("classify: %v", err)
	}
	if classification.Root.Kind != "Task" {
		t.Fatalf("root = %s", classification.Root.Kind)
	}

	compiled, err := compileTreeForTest(tree, classification)
	if err != nil {
		t.Fatalf("CompileEnvironment: %v", err)
	}

	if compiled.Template == nil {
		t.Fatal("no native manifest produced")
	}
	if len(compiled.Template.Nodes) != 1 {
		t.Fatalf("nodes = %d, want 1 (the web component)", len(compiled.Template.Nodes))
	}
	node := compiled.Template.Nodes[0]
	if node.Key != "web" || node.Kind != "CONTAINER" {
		t.Fatalf("node = %+v", node)
	}
	if node.Resources.CPUMillicores != 500 || node.Resources.MemoryMiB != 256 || node.Resources.DiskMiB != 512 {
		t.Fatalf("resources = %+v", node.Resources)
	}
	if len(node.Endpoints) != 1 || node.Endpoints[0].Key != "web" || node.Endpoints[0].TargetPort != 8080 {
		t.Fatalf("endpoint = %+v", node.Endpoints)
	}
	if len(compiled.Flags) != 1 || compiled.Flags[0].Component != "web" || compiled.Flags[0].Name != "main" {
		t.Fatalf("flags = %+v", compiled.Flags)
	}

	// The compiled manifest must pass the native validator untouched.
	result, err := validateCompiledForTest(t, compiled)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if !result.Valid {
		for _, finding := range result.Findings {
			t.Logf("finding: %s %s %s", finding.Severity, finding.Code, finding.Message)
		}
		t.Fatal("compiled manifest rejected by the native validator")
	}
}

// The mixed lab compiles its container; the library-referenced workstation is
// reported unresolved, never silently dropped.
func TestCompileMixedLabFromPackPentest(t *testing.T) {
	tree := packTree(t, "pentest")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("classify: %v", err)
	}
	compiled, err := compileTreeForTest(tree, classification)
	if err != nil {
		t.Fatalf("CompileEnvironment: %v", err)
	}
	hasContainer := false
	for _, node := range compiled.Template.Nodes {
		if node.Kind == "CONTAINER" {
			hasContainer = true
		}
	}
	if !hasContainer {
		t.Fatalf("mixed lab lost the container: %+v", compiled.Template.Nodes)
	}
	foundUnresolved := false
	for _, ref := range compiled.Unresolved {
		if strings.Contains(ref, "workstation") || strings.Contains(ref, "vm-disk") {
			foundUnresolved = true
		}
	}
	if !foundUnresolved {
		t.Fatalf("library workstation reference silently dropped: unresolved=%v", compiled.Unresolved)
	}
	if len(compiled.Template.Networks) != 2 {
		t.Fatalf("networks = %d, want 2", len(compiled.Template.Networks))
	}
	if len(compiled.Stages) != 2 {
		t.Fatalf("stages = %d, want 2", len(compiled.Stages))
	}

	result, err := validateCompiledForTest(t, compiled)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if !result.Valid {
		for _, finding := range result.Findings {
			t.Logf("finding: %s %s %s", finding.Severity, finding.Code, finding.Message)
		}
		t.Fatal("mixed manifest rejected by the native validator")
	}
}

// The ad course compiles its candidate component (participant snapshot).
func TestCompileADCourse(t *testing.T) {
	tree := packTree(t, "ad")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("classify: %v", err)
	}
	compiled, err := compileTreeForTest(tree, classification)
	if err != nil {
		t.Fatalf("CompileEnvironment: %v", err)
	}
	foundCandidate := false
	for _, node := range compiled.Template.Nodes {
		if node.Key == "candidate" {
			foundCandidate = true
		}
	}
	if !foundCandidate {
		t.Fatalf("candidate component lost: %+v", compiled.Template.Nodes)
	}
}

// compileTreeForTest runs the compiler over a classified tree.
func compileTreeForTest(tree map[string]CommitFile, classification *PackageClassification) (*pkgcompose.CompiledEnvironment, error) {
	pkgTree := make(map[string]pkgcompose.TreeFile, len(tree))
	for path, file := range tree {
		pkgTree[path] = pkgcompose.TreeFile{Path: file.Path, Mode: file.Mode, Content: file.Content}
	}
	return pkgcompose.CompileEnvironment(pkgTree, packageRootView{classification})
}

// validateCompiledForTest runs the native validator over a compiled manifest.
func validateCompiledForTest(t *testing.T, compiled *pkgcompose.CompiledEnvironment) (deployment.ValidationResult, error) {
	t.Helper()
	return deployment.ValidateTemplate(t.Context(), compiled.Template, map[string][]byte{}, nil)
}
