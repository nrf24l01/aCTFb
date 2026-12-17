package project

import (
	"strings"
	"testing"
)

// A06: the compose fixture converts into typed components with only the
// declared endpoint exposed, and the compiled manifest passes the native
// validator.
func TestComposeFixtureCompiles(t *testing.T) {
	tree := packTree(t, "compose")
	classification, err := ClassifyPackage(tree)
	if err != nil {
		t.Fatalf("classify: %v", err)
	}
	compiled, err := compileTreeForTest(tree, classification)
	if err != nil {
		t.Fatalf("CompileEnvironment: %v", err)
	}
	if compiled.Template == nil {
		t.Fatal("no manifest")
	}
	// Two services expand into two nodes.
	if len(compiled.Template.Nodes) != 2 {
		t.Fatalf("nodes = %d, want 2: %+v", len(compiled.Template.Nodes), compiled.Template.Nodes)
	}
	names := map[string]bool{}
	for _, node := range compiled.Template.Nodes {
		names[node.Key] = true
	}
	if !names["web"] || !names["second"] {
		t.Fatalf("services lost: %v", names)
	}
	// Only the declared endpoint (web) is exposed.
	exposed := 0
	for _, node := range compiled.Template.Nodes {
		if node.Key == "web" {
			if len(node.Endpoints) != 1 || node.Endpoints[0].TargetPort != 8080 || node.Endpoints[0].Exposure != "PUBLIC" {
				t.Fatalf("web endpoints = %+v", node.Endpoints)
			}
			exposed++
		} else {
			if len(node.Endpoints) != 0 {
				t.Fatalf("second exposed undeclared endpoints: %+v", node.Endpoints)
			}
		}
	}
	if exposed != 1 {
		t.Fatalf("exposed nodes = %d", exposed)
	}
	// The compose file has no unsupported keys; a diagnostic would fail the
	// honest-review contract.
	for _, diag := range compiled.Diagnostics {
		if diag.Severity == "error" {
			t.Fatalf("unexpected error diagnostic: %s %s", diag.Code, diag.Message)
		}
	}
	if !strings.Contains(compiled.Template.Nodes[0].Source.Ref, "sha256:") {
		t.Fatalf("source not pinned: %+v", compiled.Template.Nodes[0].Source)
	}

	result, err := validateCompiledForTest(t, compiled)
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if !result.Valid {
		for _, finding := range result.Findings {
			t.Logf("finding: %s %s %s", finding.Severity, finding.Code, finding.Message)
		}
		t.Fatal("compose-compiled manifest rejected by the native validator")
	}
}
