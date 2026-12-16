package builder

import (
	"context"
	"os/exec"
	"testing"
	"time"

	"github.com/nrf24l01/actfb/internal/project"
)

func TestInputHashStableAndSensitive(t *testing.T) {
	tree := map[string]project.CommitFile{
		"Dockerfile": {Path: "Dockerfile", Mode: "100644", Content: []byte("FROM alpine:3.20\n")},
		"src/main.py": {Path: "src/main.py", Mode: "100644", Content: []byte("print('hi')\n")},
	}
	recipe := Recipe{Dockerfile: "Dockerfile", Context: ".", Arguments: map[string]string{"VERSION": "1"}}

	first := InputHash(tree, recipe, "amd64", "v1-builder")
	again := InputHash(tree, recipe, "amd64", "v1-builder")
	if first != again {
		t.Fatal("identical inputs produced different hashes")
	}

	// Changing a source byte changes the hash.
	changed := map[string]project.CommitFile{
		"Dockerfile":  tree["Dockerfile"],
		"src/main.py": {Path: "src/main.py", Mode: "100644", Content: []byte("print('bye')\n")},
	}
	if InputHash(changed, recipe, "amd64", "v1-builder") == first {
		t.Fatal("changed source did not change the hash")
	}

	// Changing the recipe changes the hash.
	recipe2 := recipe
	recipe2.Arguments = map[string]string{"VERSION": "2"}
	if InputHash(tree, recipe2, "amd64", "v1-builder") == first {
		t.Fatal("changed recipe did not change the hash")
	}

	// Canvas-only changes (a new unrelated file outside the context) keep the
	// hash stable when the context excludes it.
	unrelated := map[string]project.CommitFile{
		"Dockerfile": tree["Dockerfile"],
		"src/main.py": tree["src/main.py"],
		".actfb/layout.json": {Path: ".actfb/layout.json", Mode: "100644", Content: []byte("{\"x\":1}")},
	}
	if InputHash(unrelated, recipe, "amd64", "v1-builder") != first {
		t.Fatal("layout-only change rebuilt")
	}
}

func TestBuildTreesContextExclusions(t *testing.T) {
	tree := map[string]project.CommitFile{
		"Dockerfile":      {Path: "Dockerfile", Mode: "100644", Content: []byte("FROM alpine:3.20\n")},
		"src/main.py":     {Path: "src/main.py", Mode: "100644", Content: []byte("print('hi')\n")},
		"solution/x.txt":  {Path: "solution/x.txt", Mode: "100644", Content: []byte("private answer")},
		".actfb/meta":     {Path: ".actfb/meta", Mode: "100644", Content: []byte("canvas")},
		".git/config":     {Path: ".git/config", Mode: "100644", Content: []byte("gitdata")},
	}
	context := BuildContext(tree, Recipe{Dockerfile: "Dockerfile", Context: "."})
	if _, ok := context["solution/x.txt"]; ok {
		t.Fatal("private suite leaked into the build context")
	}
	if _, ok := context[".actfb/meta"]; ok {
		t.Fatal("canvas metadata leaked into the build context")
	}
	if _, ok := context[".git/config"]; ok {
		t.Fatal("git internals leaked into the build context")
	}
	if _, ok := context["src/main.py"]; !ok {
		t.Fatal("source file lost from the build context")
	}
}

func TestParseDockerImageID(t *testing.T) {
	if got := parseImageID("sha256:abc123\n"); got != "sha256:abc123" {
		t.Fatalf("parseImageID = %q", got)
	}
}

// Real build gated on docker availability: builds the pack container-source
// fixture and reports the image digest. This proves the runner contract.
func TestRealDockerBuildContainerSource(t *testing.T) {
	if _, err := exec.LookPath("docker"); err != nil {
		t.Skip("docker binary not available")
	}
	out, err := exec.Command("docker", "info", "--format", "{{.ServerVersion}}").CombinedOutput()
	if err != nil {
		t.Skipf("docker daemon unavailable: %v (%s)", err, string(out))
	}

	tree := map[string]project.CommitFile{
		"Dockerfile": {Path: "Dockerfile", Mode: "100644", Content: []byte(
			"FROM alpine:3.20\nRUN echo 'web' > /etc/motd\nCMD [\"sh\", \"-c\", \"while true; do echo greet; sleep 60; done\"]\n")},
		"server.py": {Path: "server.py", Mode: "100644", Content: []byte("print('hello')\n")},
	}

	runner := NewDockerRunner(RunnerOptions{Timeout: 4 * time.Minute})
	result, err := runner.Build(context.Background(), BuildRequest{
		Tree:       tree,
		Recipe:     Recipe{Dockerfile: "Dockerfile", Context: "."},
		Platform:   "linux/amd64",
		TrustScope: "author",
	})
	if err != nil {
		t.Fatalf("Build: %v", err)
	}
	if result.ImageDigest == "" && result.ImageID == "" {
		t.Fatalf("no image identity: %+v", result)
	}
}
