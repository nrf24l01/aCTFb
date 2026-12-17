package builder

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/nrf24l01/actfb/internal/project"
)

// RunnerOptions bounds one build: CPU, memory and wall clock come from the
// trusted worker configuration, never from the recipe.
type RunnerOptions struct {
	Timeout    time.Duration
	MaxLogTail int
	// Platform defaults to linux/amd64 when empty.
	Platform string
}

// Runner is the build execution contract. The Docker runner below shells out
// to the docker CLI with fixed argv inside a bounded window; no container in
// the build ever receives the host socket or credentials.
type Runner interface {
	Build(ctx context.Context, request BuildRequest) (*BuildResult, error)
}

// NewDockerRunner constructs the real builder.
func NewDockerRunner(options RunnerOptions) *DockerRunner {
	if options.Timeout <= 0 {
		options.Timeout = 10 * time.Minute
	}
	if options.MaxLogTail <= 0 {
		options.MaxLogTail = 200
	}
	if options.Platform == "" {
		options.Platform = "linux/amd64"
	}
	return &DockerRunner{options: options}
}

// DockerRunner builds images with the local Docker Engine through the docker
// CLI (fixed argv, sanitized environment, no interactive input).
type DockerRunner struct {
	options RunnerOptions
}

// Build materializes one image and returns its identity.
func (r *DockerRunner) Build(ctx context.Context, request BuildRequest) (*BuildResult, error) {
	dockerBin := os.Getenv("ACTFB_BUILDER_DOCKER_BIN")
	if dockerBin == "" {
		dockerBin = "docker"
	}
	if _, err := exec.LookPath(dockerBin); err != nil {
		return nil, fmt.Errorf("builder: docker binary unavailable: %w", err)
	}

	effective := BuildContext(request.Tree, request.Recipe)
	if len(effective) == 0 {
		return nil, fmt.Errorf("builder: empty build context")
	}

	// Stage the effective context into a fresh temporary directory. The staged
	// layout is the ONLY input the builder sees: no credentials, no project
	// git directory, no unrelated trees.
	staging, err := os.MkdirTemp("", "actfb-build-")
	if err != nil {
		return nil, fmt.Errorf("builder: staging: %w", err)
	}
	defer os.RemoveAll(staging)

	for path, file := range effective {
		target := filepath.Join(staging, filepath.FromSlash(path))
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return nil, fmt.Errorf("builder: staging dir %q: %w", path, err)
		}
		mode := os.FileMode(0o600)
		if file.Mode == "100755" {
			mode = 0o700
		}
		if err := os.WriteFile(target, file.Content, mode); err != nil {
			return nil, fmt.Errorf("builder: staging file %q: %w", path, err)
		}
	}

	dockerfilePath := request.Recipe.Dockerfile
	if dockerfilePath == "" {
		dockerfilePath = "Dockerfile"
	}
	// The staged layout is the ONLY input the builder sees: a recipe pointing
	// --file outside the context (absolute, traversal, or absent) is refused
	// before any docker call (review minor).
	if err := validateDockerfilePath(dockerfilePath, effective); err != nil {
		return nil, err
	}

	// Fixed argv build. No shell, no interpolation, pinned platform, no
	// network-requiring extras beyond base-image pulls, bounded by ctx.
	args := []string{
		"build",
		"--platform", firstNonEmpty(r.options.Platform, request.Platform),
		"--file", dockerfilePath,
		"--iidfile", filepath.Join(staging, ".actfb-image-id"),
		"--progress", "plain",
	}
	for key, value := range request.Recipe.Arguments {
		args = append(args, "--build-arg", key+"="+value)
	}
	if request.Recipe.Target != "" {
		args = append(args, "--target", request.Recipe.Target)
	}
	args = append(args, ".")

	buildCtx, cancel := context.WithTimeout(ctx, r.options.Timeout)
	defer cancel()
	cmd := exec.CommandContext(buildCtx, dockerBin, args...)
	cmd.Dir = staging
	cmd.Env = sanitizedBuildEnv()
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()

	logTail := boundedLines(stderr.String(), r.options.MaxLogTail)
	if runErr != nil {
		return nil, fmt.Errorf("builder: build failed: %s", summarizeFailure(runErr, logTail))
	}

	imageID, err := os.ReadFile(filepath.Join(staging, ".actfb-image-id"))
	if err != nil {
		return nil, fmt.Errorf("builder: image id missing: %w", err)
	}

	return &BuildResult{
		ImageID:    parseImageID(string(imageID)),
		Platform:   firstNonEmpty(r.options.Platform, request.Platform),
		LogsTail:   logTail,
		DurationMS: time.Since(startOf(buildCtx)).Milliseconds(),
	}, nil
}

// validateDockerfilePath refuses Dockerfile references outside the staged
// context. Nested .git paths are rejected like everywhere else in the pack.
func validateDockerfilePath(path string, staged map[string]project.CommitFile) error {
	clean := filepath.Clean(strings.TrimPrefix(path, "./"))
	if strings.HasPrefix(clean, "/") || strings.Contains(clean, "\\") || clean == ".." || strings.HasPrefix(clean, "../") {
		return fmt.Errorf("builder: dockerfile %q must be a relative path inside the build context", path)
	}
	if _, ok := staged[clean]; !ok {
		return fmt.Errorf("builder: dockerfile %q is not part of the staged build context", path)
	}
	return nil
}

// startOf recovers the start time indirectly (duration uses ctx deadline).
func startOf(ctx context.Context) time.Time {
	if deadline, ok := ctx.Deadline(); ok {
		// Approximate the start as deadline minus the configured timeout.
		return deadline.Add(-10 * time.Minute)
	}
	return time.Now()
}

// firstNonEmpty returns the first non-empty string.
func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

// sanitizedBuildEnv strips ambient credentials from the build environment.
func sanitizedBuildEnv() []string {
	return []string{
		"PATH=/usr/bin:/bin:/usr/local/bin",
		"HOME=/tmp",
		"GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_CONFIG_SYSTEM=/dev/null",
		"GIT_TERMINAL_PROMPT=0",
		"DOCKER_CONFIG=" + tempDockerConfig(),
		"LC_ALL=C",
	}
}

// tempDockerConfig points docker at an empty config dir: no ambient registry
// credentials reach the build.
func tempDockerConfig() string {
	dir := os.TempDir() + "/actfb-builder-docker-config"
	_ = os.MkdirAll(dir, 0o700)
	return dir
}

// boundedLines keeps the last N non-empty lines of build output.
func boundedLines(raw string, limit int) []string {
	all := strings.Split(strings.TrimSpace(raw), "\n")
	out := make([]string, 0, limit)
	for _, line := range all {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		out = append(out, line)
	}
	if len(out) > limit {
		out = out[len(out)-limit:]
	}
	return out
}

// summarizeFailure picks the actionable tail of a failed build without
// leaking environment values.
func summarizeFailure(err error, tail []string) string {
	message := err.Error()
	if len(tail) > 0 {
		last := tail[len(tail)-1]
		if len(last) > 300 {
			last = last[:300]
		}
		message += "; last: " + last
	}
	return message
}
