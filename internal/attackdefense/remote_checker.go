package attackdefense

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/nrf24l01/actfb/internal/runtime/containerapi"
)

// RemoteChecker executes the isolated checker on a runner machine (a remote
// compute integration), following the instance trust model: the trusted
// ad-worker resolves the integration (strict settings, sealed credentials),
// creates the container with the same isolation flags as the local path, and
// ships the sanitized checkouts through the Engine API archive endpoint. Host
// bind mounts are never used — the runner machine never sees worker-local
// filesystem paths.
type RemoteChecker struct {
	client      *containerapi.Client
	allowPull   bool
	helperImage string
}

// NewRemoteChecker builds a runner-backed checker. The client must already be
// connected to the runner's Engine API endpoint. helperImage is the image the
// short-lived upload helper uses (the checker image itself: pinned, already
// present on the runner after the pull, and contains a shell).
func NewRemoteChecker(client *containerapi.Client, allowPull bool, helperImage string) *RemoteChecker {
	return &RemoteChecker{client: client, allowPull: allowPull, helperImage: helperImage}
}

// ValidateRunnerImage is enforced before dispatch (the module's runner image
// must already be on the worker allowlist); the checker itself re-checks the
// digest-pinned shape only.
func (c *RemoteChecker) ValidateRunnerImage(image string) error {
	if err := ValidateRunnerImage(image, []string{image}); err != nil && !errors.Is(err, ErrRunnerUnavailable) {
		return err
	}
	return nil
}

// Check runs the checker container on the runner and extracts one verdict.
//
// Checkout delivery is two-phase through platform volumes (the instance
// pipeline's file mechanism): the Engine API refuses archive writes into a
// read-only-rootfs container, so the sanitized checkouts are uploaded via a
// short-lived helper container into per-attempt volumes, then mounted
// read-only into the checker. Host bind mounts are never used and the runner
// machine never sees worker-local paths.
func (c *RemoteChecker) Check(ctx context.Context, req CheckRequest) (CheckResult, error) {
	if c == nil || c.client == nil {
		return CheckResult{}, ErrNoChecker
	}
	if err := ValidateRunnerImage(req.Image, []string{req.Image}); err != nil {
		return CheckResult{}, err
	}
	if req.Kind != RunKindExploit && req.Kind != RunKindPatch {
		return CheckResult{}, ErrInvalidVerdict
	}
	if !safeMountPath(req.SourceDir) || !safeMountPath(req.ExploitDir) {
		return CheckResult{}, ErrCheckerFailed
	}
	if req.Timeout <= 0 || req.Timeout > time.Hour {
		req.Timeout = 10 * time.Minute
	}

	if c.allowPull {
		if err := c.client.PullImage(ctx, req.Image); err != nil {
			return CheckResult{}, fmt.Errorf("%w: checker image pull on runner: %s", ErrCheckerFailed, sanitizeDiagnostic(err))
		}
	}

	name := containerName(req.RunID)
	sourceVolume := "actfb-src-" + req.RunID.String()
	exploitVolume := "actfb-exp-" + req.RunID.String()
	spec := containerapi.ContainerSpec{
		Name:  name,
		Image: req.Image,
		Cmd:   checkerArgs(req),
		Env: []string{
			"ACTFB_RUN_KIND=" + req.Kind,
			"ACTFB_RUN_ID=" + req.RunID.String(),
			"ACTFB_TIMEOUT_SECONDS=" + fmt.Sprintf("%d", int(req.Timeout.Seconds())),
			"HOME=/tmp",
		},
		User:            "65534:65534",
		WorkingDir:      "/work",
		NetworkMode:     "none",
		ReadOnlyRootFS:  true,
		CapDrop:         []string{"ALL"},
		NoNewPrivileges: true,
		Tmpfs:           map[string]string{"/tmp": "rw,noexec,nosuid,nodev,size=64m"},
		Mounts: []containerapi.Mount{
			{Type: "volume", Source: sourceVolume, Target: "/source", ReadOnly: true},
			{Type: "volume", Source: exploitVolume, Target: "/exploit", ReadOnly: true},
		},
		Labels: map[string]string{
			"actfb.managed":   "true",
			"actfb.component": "ad-checker",
		},
	}
	containerID, err := c.client.CreateContainer(ctx, spec)
	if err != nil {
		return CheckResult{}, fmt.Errorf("%w: checker create on runner: %s", ErrCheckerFailed, sanitizeDiagnostic(err))
	}

	// Two-phase checkout delivery: helper container writes the sanitized
	// trees into per-attempt volumes; the checker mounts them read-only.
	volumeLabels := map[string]string{"actfb.managed": "true", "actfb.run": req.RunID.String()}
	if err := c.client.CreateVolume(ctx, sourceVolume, volumeLabels); err != nil {
		_ = c.cleanup(ctx, containerID)
		return CheckResult{}, fmt.Errorf("%w: source volume create: %s", ErrCheckerFailed, sanitizeDiagnostic(err))
	}
	if err := c.client.CreateVolume(ctx, exploitVolume, volumeLabels); err != nil {
		_ = c.cleanup(ctx, containerID)
		_ = c.client.RemoveVolume(ctx, sourceVolume)
		return CheckResult{}, fmt.Errorf("%w: exploit volume create: %s", ErrCheckerFailed, sanitizeDiagnostic(err))
	}
	if err := c.uploadViaHelper(ctx, sourceVolume, "/source", req.SourceDir); err != nil {
		_ = c.cleanup(ctx, containerID)
		_ = c.client.RemoveVolume(ctx, sourceVolume)
		_ = c.client.RemoveVolume(ctx, exploitVolume)
		return CheckResult{}, fmt.Errorf("%w: checkout upload to runner: %s", ErrCheckerFailed, sanitizeDiagnostic(err))
	}
	if err := c.uploadViaHelper(ctx, exploitVolume, "/exploit", req.ExploitDir); err != nil {
		_ = c.cleanup(ctx, containerID)
		_ = c.client.RemoveVolume(ctx, sourceVolume)
		_ = c.client.RemoveVolume(ctx, exploitVolume)
		return CheckResult{}, fmt.Errorf("%w: exploit upload to runner: %s", ErrCheckerFailed, sanitizeDiagnostic(err))
	}

	runCtx, cancel := context.WithTimeout(ctx, req.Timeout)
	defer cancel()
	if err := c.client.StartContainer(runCtx, containerID); err != nil {
		logs, _ := c.client.Logs(ctx, containerID, 200)
		_ = c.cleanup(ctx, containerID)
		c.removeVolumes(ctx, sourceVolume, exploitVolume)
		return CheckResult{Logs: splitRemoteLogs(logs)}, fmt.Errorf("%w: checker start on runner: %s", ErrCheckerFailed, sanitizeDiagnostic(err))
	}

	exitCode, waitErr := c.waitContainer(runCtx, containerID)
	logsRaw, logErr := c.client.Logs(ctx, containerID, 2000)
	removeErr := c.cleanup(ctx, containerID)
	c.removeVolumes(ctx, sourceVolume, exploitVolume)
	logs := splitRemoteLogs(logsRaw)
	if logErr != nil {
		logs = append(logs, sanitizeDiagnostic(logErr))
	}

	if waitErr != nil {
		if errors.Is(waitErr, context.DeadlineExceeded) || errors.Is(runCtx.Err(), context.DeadlineExceeded) {
			return CheckResult{Logs: logs}, fmt.Errorf("%w: checker timed out on runner", ErrCheckerFailed)
		}
		return CheckResult{Logs: logs}, fmt.Errorf("%w: checker wait on runner: %s", ErrCheckerFailed, sanitizeDiagnostic(waitErr))
	}
	if exitCode != 0 {
		// The checker contract requires exit 0: outcomes ride the verdict
		// JSON alone; a nonzero exit is an infrastructure failure.
		return CheckResult{Logs: logs}, fmt.Errorf("%w: checker exited nonzero (%d)", ErrCheckerFailed, exitCode)
	}
	if removeErr != nil {
		logs = append(logs, sanitizeDiagnostic(removeErr))
	}

	verdictRaw, logLines, verdictCount := extractVerdict([]byte(strings.Join(logs, "\n")))
	logLines = append(logs, logLines...)
	logs = sanitizeLogLines(logLines, req.Vulnerabilities)
	if verdictCount != 1 {
		return CheckResult{Logs: logs}, fmt.Errorf("%w: exactly one verdict line required", ErrInvalidVerdict)
	}
	verdict, err := ParseVerdict(verdictRaw, req.Vulnerabilities)
	if err != nil {
		return CheckResult{Logs: logs}, err
	}
	return CheckResult{Verdict: verdict, Logs: logs}, nil
}

// uploadTree ships one checkout directory into the container through the
// archive endpoint. Committed file modes are preserved (0644 data, 0755
// executable) exactly like the local sanitized checkout.
func (c *RemoteChecker) uploadTree(ctx context.Context, containerID, target, sourceDir string) error {
	files := []containerapi.ArchiveFile{}
	err := filepath.WalkDir(sourceDir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(sourceDir, path)
		if err != nil {
			return err
		}
		mode := int64(0o644)
		if info.Mode().Perm()&0o100 != 0 {
			mode = 0o755
		}
		files = append(files, containerapi.ArchiveFile{
			Name:    filepath.ToSlash(relative),
			Mode:    mode,
			Content: content,
		})
		return nil
	})
	if err != nil {
		return err
	}
	if len(files) == 0 {
		return errors.New("checkout is empty")
	}
	return c.client.UploadFiles(ctx, containerID, target, files)
}

// waitContainer polls the runner until the container exits or the deadline
// passes. The deadline is owned by the caller's bounded context.
func (c *RemoteChecker) waitContainer(ctx context.Context, containerID string) (int, error) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		state, err := c.client.InspectContainer(ctx, containerID)
		if err != nil {
			return -1, err
		}
		if !state.Detail.Running && state.Detail.Status != "created" {
			return state.Detail.ExitCode, nil
		}
		select {
		case <-ctx.Done():
			return -1, ctx.Err()
		case <-ticker.C:
		}
	}
}

func (c *RemoteChecker) cleanup(ctx context.Context, containerID string) error {
	cleanupCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return c.client.RemoveContainer(cleanupCtx, containerID, true)
}

// uploadViaHelper ships one checkout directory into the target volume through
// a short-lived helper container: the Engine API refuses archive writes into
// read-only-rootfs containers, and the helper has a writable rootfs with the
// volume mounted where the archive PUT can reach it.
func (c *RemoteChecker) uploadViaHelper(ctx context.Context, volumeName, targetDir, sourceDir string) error {
	files := []containerapi.ArchiveFile{}
	err := filepath.WalkDir(sourceDir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(sourceDir, path)
		if err != nil {
			return err
		}
		mode := int64(0o644)
		if info.Mode().Perm()&0o100 != 0 {
			mode = 0o755
		}
		files = append(files, containerapi.ArchiveFile{
			Name:    filepath.ToSlash(relative),
			Mode:    mode,
			Content: content,
		})
		return nil
	})
	if err != nil {
		return err
	}
	if len(files) == 0 {
		return errors.New("checkout is empty")
	}
	helperID, err := c.client.CreateContainer(ctx, containerapi.ContainerSpec{
		Name:        "actfb-upload-" + volumeName[strings.LastIndex(volumeName, "-")+1:] + "-" + strings.TrimPrefix(targetDir, "/"),
		Image:       c.helperImage,
		Cmd:         []string{"true"},
		NetworkMode: "none",
		Mounts:      []containerapi.Mount{{Type: "volume", Source: volumeName, Target: targetDir}},
		Labels:      map[string]string{"actfb.managed": "true", "actfb.component": "ad-upload"},
	})
	if err != nil {
		return err
	}
	if err := c.client.UploadFiles(ctx, helperID, targetDir, files); err != nil {
		_ = c.client.RemoveContainer(ctx, helperID, true)
		return err
	}
	return c.client.RemoveContainer(ctx, helperID, false)
}

func (c *RemoteChecker) removeVolumes(ctx context.Context, names ...string) {
	for _, name := range names {
		_ = c.client.RemoveVolume(ctx, name)
	}
}

// splitRemoteLogs normalizes merged container log output into lines.
func splitRemoteLogs(raw string) []string {
	lines := make([]string, 0, 64)
	scanner := bufio.NewScanner(strings.NewReader(strings.ReplaceAll(raw, "\r\n", "\n")))
	scanner.Buffer(make([]byte, 0, 64<<10), MaxCheckerLogLine)
	for scanner.Scan() {
		line := strings.TrimRight(scanner.Text(), "\r")
		if line != "" {
			lines = append(lines, line)
		}
	}
	return lines
}

// checkerArgs is the exact checker invocation shared by the local CLI and the
// runner paths (parity with DockerChecker.containerArgs).
func checkerArgs(req CheckRequest) []string {
	args := []string{
		"--run-kind", req.Kind,
		"--source", "/source",
		"--exploit", "/exploit",
	}
	for _, vulnerability := range req.Vulnerabilities {
		args = append(args, "--selector", vulnerability.Key+"="+vulnerability.ExploitSelector+"|"+vulnerability.PatchSelector)
	}
	return args
}

var _ = bytes.MinRead
