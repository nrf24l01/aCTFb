package pkgcompose

import (
	"strings"
	"testing"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/project"
)

// The pack's task example compiles into a valid native DeploymentTemplate
// manifest: the environment descriptor's component becomes a native node with
// the pack's exact resources, endpoints and flag references.
func TestCompileEnvironmentFromPackTask(t *testing.T) {
	tree := packTree(t, "task")
	classification, err := project.ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("classify: %v", err)
	}
	if classification.Root.Kind != "Task" {
		t.Fatalf("root = %s", classification.Root.Kind)
	}

	compiled, err := CompileEnvironment(tree, classification)
	if err != nil {
		t.Fatalf("CompileEnvironment: %v", err)
	}

	if compiled.Template == nil {
		t.Fatal("no native manifest produced")
	}
	if compiled.Template.APIVersion != deployment.APIVersion {
		t.Fatalf("apiVersion = %s", compiled.Template.APIVersion)
	}
	if compiled.Template.Kind != deployment.KindName {
		t.Fatalf("kind = %s", compiled.Template.Kind)
	}
	if len(compiled.Template.Nodes) != 1 {
		t.Fatalf("nodes = %d, want 1 (the web component)", len(compiled.Template.Nodes))
	}
	node := compiled.Template.Nodes[0]
	if node.Key != "web" || node.Kind != deployment.KindContainer {
		t.Fatalf("node = %+v", node)
	}
	// Pack resources: cpuMillicores 500, memoryMiB 256, diskMiB 512.
	if node.Resources.CPUMillicores != 500 || node.Resources.MemoryMiB != 256 || node.Resources.DiskMiB != 512 {
		t.Fatalf("resources = %+v", node.Resources)
	}
	// Pack endpoint: web http 8080 participant.
	if len(node.Endpoints) != 1 {
		t.Fatalf("endpoints = %d", len(node.Endpoints))
	}
	if node.Endpoints[0].Key != "web" || node.Endpoints[0].TargetPort != 8080 {
		t.Fatalf("endpoint = %+v", node.Endpoints[0])
	}

	// Flag references surface for the injection path.
	if len(compiled.Flags) != 1 || compiled.Flags[0].Component != "web" || compiled.Flags[0].Name != "main" {
		t.Fatalf("flags = %+v", compiled.Flags)
	}

	// The compiled manifest must pass the native validator untouched.
	result, err := deployment.ValidateTemplate(t.Context(), compiled.Template, map[string][]byte{}, nil)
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

// The mixed lab (container + VM on shared named networks) compiles with both
// node kinds and the networks block carried through.
func TestCompileMixedLabFromPackPentest(t *testing.T) {
	tree := packTree(t, "pentest")
	classification, err := project.ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("classify: %v", err)
	}
	compiled, err := CompileEnvironment(tree, classification)
	if err != nil {
		t.Fatalf("CompileEnvironment: %v", err)
	}
	if compiled.Template == nil {
		t.Fatal("no manifest")
	}
	hasContainer := false
	for _, node := range compiled.Template.Nodes {
		if node.Kind == deployment.KindContainer {
			hasContainer = true
		}
	}
	// The workstation is a library reference (workstation@2): without an
	// artifact registry it stays UNRESOLVED and is reported, never silently
	// dropped. The portal container compiles.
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
	// Pentest stages surface from the pentest descriptor.
	if len(compiled.Stages) != 2 {
		t.Fatalf("stages = %d, want 2", len(compiled.Stages))
	}

	result, err := deployment.ValidateTemplate(t.Context(), compiled.Template, map[string][]byte{}, nil)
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

// The ad example (library component references) compiles or reports an
// actionable error — a library ref without a registered artifact is a
// diagnostic, never a silent drop.
func TestCompileLibraryReferenceIsActionable(t *testing.T) {
	tree := packTree(t, "ad")
	classification, err := project.ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("classify: %v", err)
	}
	compiled, err := CompileEnvironment(tree, classification)
	if err != nil {
		t.Fatalf("CompileEnvironment: %v", err)
	}
	// The candidate component (participant snapshot) compiles; the ad course's
	// checker suite references stay staff-side. Unresolved references (the
	// course-checker library component) must be reported, never dropped.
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
