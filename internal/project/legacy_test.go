package project

import (
	"os"
	"os/exec"
	"testing"
)

func loadLegacyTaskTar(t *testing.T) []byte {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git binary not available")
	}
	data, err := os.ReadFile("../../task.tar")
	if err != nil {
		t.Skipf("original task.tar unavailable: %v", err)
	}
	return data
}

// A02: the original task.tar (environment-only example) converts into a
// reviewable plan with the proposed SSH endpoint, explicit warnings and zero
// script execution.
func TestLegacyTaskTarProducesReviewablePlan(t *testing.T) {
	data := loadLegacyTaskTar(t)
	tree, err := NormalizeArchive("task.tar", data)
	if err != nil {
		t.Fatalf("normalize legacy task.tar: %v", err)
	}
	if _, ok := tree["manifest.yaml"]; !ok {
		t.Fatalf("manifest.yaml missing: %v", treeKeys(tree))
	}
	if _, ok := tree["docker-compose.yml"]; !ok {
		t.Fatal("docker-compose.yml missing")
	}

	plan, err := PlanLegacyImport(tree)
	if err != nil {
		t.Fatalf("PlanLegacyImport: %v", err)
	}

	if !plan.Recognized {
		t.Fatal("legacy format not recognized")
	}

	// The compose service is challenge with target port 22 (SSH).
	foundSSH := false
	for _, endpoint := range plan.Environment.Endpoints {
		if endpoint.Protocol == "ssh" && endpoint.TargetPort == 22 {
			foundSSH = true
		}
	}
	if !foundSSH {
		t.Fatalf("no ssh:22 endpoint in plan: %+v", plan.Environment.Endpoints)
	}

	// The publication and lifecycle moved to core: the plan must not carry a
	// host port publication ("2222:22" style) in component endpoints.
	for _, endpoint := range plan.Environment.Endpoints {
		if endpoint.HostPort != 0 {
			t.Fatalf("endpoint %s still publishes host port %d", endpoint.Name, endpoint.HostPort)
		}
	}

	// FLAG becomes a subject flag input, not a literal env value.
	foundFlagInput := false
	for _, flag := range plan.Flags {
		if flag.Name == "FLAG" && flag.Source == "subject" {
			foundFlagInput = true
		}
	}
	if !foundFlagInput {
		t.Fatalf("FLAG not converted to subject input: %+v", plan.Flags)
	}

	// Fixed credentials and fallback flag must be flagged for a decision.
	warned := map[string]bool{}
	for _, warning := range plan.Warnings {
		warned[warning.Code] = true
	}
	if !warned["FIXED_CREDENTIALS"] {
		t.Fatalf("no FIXED_CREDENTIALS warning: %+v", plan.Warnings)
	}
	if !warned["FALLBACK_FLAG"] {
		t.Fatalf("no FALLBACK_FLAG warning: %+v", plan.Warnings)
	}

	// prepare.sh stays in the tree but is inert; setup.sh is preserved in the
	// image build context.
	if _, ok := tree["prepare.sh"]; !ok {
		t.Fatal("prepare.sh lost from tree")
	}
	if !plan.PrepareScriptInert {
		t.Fatal("prepare.sh not marked inert")
	}
	if _, ok := tree["setup.sh"]; !ok {
		t.Fatal("setup.sh lost from build context")
	}

	// docs/ and unrelated files are excluded from the build context after
	// review; the compose descriptor and inert prepare.sh also stay out.
	excluded := map[string]bool{}
	for _, excludedPath := range plan.ExcludedFromContext {
		excluded[excludedPath] = true
	}
	for _, required := range []string{"docs", "manifest.yaml"} {
		if !excluded[required] {
			t.Fatalf("%q not excluded from build context: %+v", required, plan.ExcludedFromContext)
		}
	}
	for _, allowed := range []string{"docs", "manifest.yaml", "docker-compose.yml", "prepare.sh"} {
		if excluded[allowed] {
			delete(excluded, allowed)
		}
	}
	for leftover := range excluded {
		t.Fatalf("unexpected exclusion %q", leftover)
	}
	if len(plan.ExcludedFromContext) == 0 {
		t.Fatal("nothing excluded from build context")
	}
	// setup.sh must remain part of the image build context per the spec.
	for _, excludedPath := range plan.ExcludedFromContext {
		if excludedPath == "setup.sh" {
			t.Fatal("setup.sh excluded from build context; the spec preserves it in the image")
		}
	}
}

// Import executes zero uploaded scripts: a malicious prepare.sh must never run.
func TestLegacyImportExecutesZeroScripts(t *testing.T) {
	tree := map[string]CommitFile{
		"manifest.yaml":      {Path: "manifest.yaml", Mode: "100644", Content: []byte("instance: container\nconnection:\n  command: \"ssh -p {{ .ssh_port }} ctf@{{ .host }}\"\nports:\n  - {name: ssh, type: ssh, port: \"{{ .ssh_port }}\"}\n")},
		"docker-compose.yml": {Path: "docker-compose.yml", Mode: "100644", Content: []byte("services:\n  challenge:\n    build:\n      context: .\n      dockerfile: Dockerfile\n    image: suid-ssh-ctf:latest\n    environment:\n      FLAG: \"${FLAG:-}\"\n    ports:\n      - \"{{ .ssh_port }}:22\"\n    restart: unless-stopped\n")},
		"Dockerfile":         {Path: "Dockerfile", Mode: "100644", Content: []byte("FROM alpine:3.20\nCOPY setup.sh /setup.sh\n")},
		"setup.sh":           {Path: "setup.sh", Mode: "100755", Content: []byte("#!/bin/sh\ntouch /tmp/pwned-setup\n")},
		"prepare.sh":         {Path: "prepare.sh", Mode: "100755", Content: []byte("#!/bin/sh\ntouch /tmp/pwned-prepare\n")},
	}
	plan, err := PlanLegacyImport(tree)
	if err != nil {
		t.Fatalf("PlanLegacyImport: %v", err)
	}
	if !plan.Recognized {
		t.Fatal("legacy format not recognized")
	}
	if _, err := os.Stat("/tmp/pwned-setup"); err == nil {
		t.Fatal("setup.sh executed during import")
	}
	if _, err := os.Stat("/tmp/pwned-prepare"); err == nil {
		t.Fatal("prepare.sh executed during import")
	}
	_ = plan
}
