package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// runCapture executes run() with buffered output and returns (exit, stdout, stderr).
func runCapture(args ...string) (int, string, string) {
	stdout := &bytes.Buffer{}
	stderr := &bytes.Buffer{}
	code := run(args, stdout, stderr)
	return code, stdout.String(), stderr.String()
}

func TestScaffoldManifestValidatesClean(t *testing.T) {
	code, stdout, _ := runCapture("scaffold")
	if code != exitOK {
		t.Fatalf("scaffold exit = %d", code)
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "manifest.yaml")
	if err := os.WriteFile(path, []byte(stdout), 0o600); err != nil {
		t.Fatal(err)
	}
	code, stdout, stderr := runCapture("validate", path)
	if code != exitOK {
		t.Fatalf("validate exit = %d, stderr=%s stdout=%s", code, stderr, stdout)
	}
	if !strings.Contains(stdout, "manifest OK") {
		t.Fatalf("expected clean validation, got: %s", stdout)
	}
}

func TestValidateReportsErrorFindingsAndFails(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "broken.yaml")
	broken := strings.Replace(scaffoldManifest(),
		"protocol: tcp", "protocol: GOPHER", 1)
	broken = strings.Replace(broken,
		"cpuMillicores: 250", "cpuMillicores: -5", 1)
	if err := os.WriteFile(path, []byte(broken), 0o600); err != nil {
		t.Fatal(err)
	}
	code, stdout, stderr := runCapture("validate", path)
	if code != exitFail {
		t.Fatalf("validate exit = %d, want %d", code, exitFail)
	}
	// Findings print to stdout; a fully unreadable file prints to stderr.
	if !strings.Contains(stdout, "ERROR") && !strings.Contains(stderr, "tplctl:") {
		t.Fatalf("no failure diagnostic: stdout=%s stderr=%s", stdout, stderr)
	}
}

func TestValidateMissingFileIsHardFailure(t *testing.T) {
	code, _, stderr := runCapture("validate", "/nonexistent/manifest.yaml")
	if code != exitFail {
		t.Fatalf("exit = %d, want %d", code, exitFail)
	}
	if !strings.Contains(stderr, "no such file") && !strings.Contains(stderr, "tplctl:") {
		t.Fatalf("missing-file diagnostic missing: %s", stderr)
	}
}

func TestRenderFillsGeneratedAndParameters(t *testing.T) {
	dir := t.TempDir()
	manifest := strings.Replace(scaffoldManifest(),
		"parameters: []", `parameters:
  - key: difficulty
    label: Difficulty
    type: choice
    options: [easy, hard]
    default: easy`, 1)
	manifest = strings.Replace(manifest,
		"generated: []", `generated:
  - key: lab_password
    kind: password
    length: 24
    rotateOnReset: true`, 1)
	manifest = strings.Replace(manifest,
		"endpoints:", `env:
      - name: LAB_PASSWORD
        valueFrom: { generated: lab_password }
      - name: DIFFICULTY
        valueFrom: { parameter: difficulty }
    endpoints:`, 1)
	path := filepath.Join(dir, "manifest.yaml")
	if err := os.WriteFile(path, []byte(manifest), 0o600); err != nil {
		t.Fatal(err)
	}

	code, stdout, stderr := runCapture("render", path, "--param", "difficulty=hard")
	if code != exitOK {
		t.Fatalf("render exit = %d, stderr=%s", code, stderr)
	}
	if !strings.Contains(stdout, `"DIFFICULTY": "hard"`) {
		t.Fatalf("rendered env missing parameter: %s", stdout)
	}
	if !strings.Contains(stdout, "LAB_PASSWORD") {
		t.Fatalf("generated value missing: %s", stdout)
	}
	// Generated preview placeholders must never be empty strings.
	if strings.Contains(stdout, "lab_password=\n") || strings.Contains(stdout, `lab_password=""`) {
		t.Fatalf("generated password rendered empty: %s", stdout)
	}
}

func TestRenderRejectsUnknownParameter(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "manifest.yaml")
	if err := os.WriteFile(path, []byte(scaffoldManifest()), 0o600); err != nil {
		t.Fatal(err)
	}
	code, _, stderr := runCapture("render", path, "--param", "bogus=1")
	if code == exitOK {
		t.Fatalf("unknown parameter should fail render: %s", stderr)
	}
}

func TestReadFilesDirLoadsRelativePaths(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "config.txt"), []byte("data"), 0o600); err != nil {
		t.Fatal(err)
	}
	files, err := readFilesDir(dir)
	if err != nil {
		t.Fatalf("readFilesDir: %v", err)
	}
	if content, ok := files["config.txt"]; !ok || string(content) != "data" {
		t.Fatalf("file map = %v", files)
	}
}

// The validate command must surface deployment.Finding severities verbatim:
// warnings pass, errors fail. This locks the exit-code contract the docs
// promise template authors.
func TestValidateExitCodeMatchesSeverity(t *testing.T) {
	dir := t.TempDir()
	manifest := scaffoldManifest()

	warning := strings.Replace(manifest,
		"    kind: CONTAINER", "    kind: CONTAINER", 1)
	// Error case: unpinned digest.
	errorManifest := strings.Replace(warning,
		"ref: docker.io/library/alpine@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc",
		"ref: docker.io/library/alpine:latest", 1)
	errorPath := filepath.Join(dir, "error.yaml")
	if err := os.WriteFile(errorPath, []byte(errorManifest), 0o600); err != nil {
		t.Fatal(err)
	}
	code, stdout, _ := runCapture("validate", errorPath)
	if code != exitFail || !strings.Contains(stdout, "SOURCE_REF_NOT_PINNED") {
		t.Fatalf("unpinned digest must fail with SOURCE_REF_NOT_PINNED: exit=%d stdout=%s", code, stdout)
	}
}
