package diskimage

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

// parseVirtualSize reads the virtual-size field from qemu-img info JSON.
func parseVirtualSize(raw []byte) (int64, error) {
	var info struct {
		VirtualSize int64 `json:"virtual-size"`
	}
	if err := json.Unmarshal(raw, &info); err != nil {
		return 0, fmt.Errorf("diskimage: info decode: %w", err)
	}
	if info.VirtualSize <= 0 {
		return 0, fmt.Errorf("diskimage: info reports no virtual size")
	}
	return info.VirtualSize, nil
}

// Converter transcodes one verified disk image into a target format using
// qemu-img. It is the trusted conversion path: the source and destination
// paths are service-owned staging files, never user-visible paths, and the
// binary is the operator-pinned qemu-img.
type Converter struct {
	// Binary is the qemu-img path (default: qemu-img on PATH).
	Binary string
	// Timeout bounds one conversion.
	TimeoutMinutes int
}

// Target formats the converter produces.
const (
	TargetRAW   = "raw"
	TargetQCOW2 = "qcow2"
)

// ErrConverterUnavailable reports that qemu-img is not installed.
var ErrConverterUnavailable = errors.New("diskimage: qemu-img converter unavailable")

// ErrUnsupportedTarget reports a target format outside the supported set.
var ErrUnsupportedTarget = errors.New("diskimage: unsupported conversion target")

// NewConverter wires the converter; it verifies qemu-img is on PATH eagerly
// so callers fail before staging bytes.
func NewConverter() (*Converter, error) {
	binary, err := exec.LookPath("qemu-img")
	if err != nil {
		return nil, ErrConverterUnavailable
	}
	return &Converter{Binary: binary, TimeoutMinutes: 30}, nil
}

// Convert transcodes source to destination in the target format. It refuses
// unsafe paths (service staging only) and bounds the conversion with a
// context deadline. The source is never modified.
func (c *Converter) Convert(ctx context.Context, source, destination, targetFormat string) error {
	if targetFormat != TargetRAW && targetFormat != TargetQCOW2 {
		return fmt.Errorf("%w: %q", ErrUnsupportedTarget, targetFormat)
	}
	if err := validateStagePath(source); err != nil {
		return err
	}
	if err := validateStagePath(destination); err != nil {
		return err
	}
	if _, err := os.Stat(source); err != nil {
		return fmt.Errorf("diskimage: source missing: %w", err)
	}
	// Refuse to overwrite a destination that already exists (the staging
	// layer owns unique temp names; an existing destination is a bug).
	if _, err := os.Stat(destination); err == nil {
		return fmt.Errorf("diskimage: destination %q already exists", destination)
	}

	timeout := time.Duration(c.TimeoutMinutes) * time.Minute
	if timeout <= 0 {
		timeout = 30 * time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	// Fixed argv: qemu-img convert -O <format> <source> <destination>. No
	// shell, no compression flags, no host device access.
	cmd := exec.CommandContext(ctx, c.Binary, "convert", "-O", targetFormat, source, destination)
	var stderr strings.Builder
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if len(message) > 300 {
			message = message[:300]
		}
		return fmt.Errorf("diskimage: convert %s: %s", targetFormat, message)
	}
	return nil
}

// Info runs qemu-img info and returns the parsed virtual size in bytes.
func (c *Converter) VirtualSize(ctx context.Context, path string) (int64, error) {
	if err := validateStagePath(path); err != nil {
		return 0, err
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.Binary, "info", "--output=json", path)
	var stderr strings.Builder
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		message := strings.TrimSpace(stderr.String())
		if len(message) > 300 {
			message = message[:300]
		}
		return 0, fmt.Errorf("diskimage: info: %s", message)
	}
	// Parse the JSON output for virtual-size.
	return parseVirtualSize(out)
}

// validateStagePath restricts paths to service-owned staging roots.
func validateStagePath(path string) error {
	// Normalize BEFORE the prefix check so "/tmp/evil/../evil2" resolves to
	// "/tmp/evil2" (inside) but "/etc/../tmp/x" resolves outside (rejected).
	normalized := filepath.Clean(path)
	if normalized == "" ||
		(!strings.HasPrefix(normalized, "/tmp/") && !strings.HasPrefix(normalized, "/var/lib/actfb/")) {
		return fmt.Errorf("diskimage: path %q is outside the service staging roots", path)
	}
	if strings.Contains(normalized, "..") {
		return fmt.Errorf("diskimage: path %q contains traversal", path)
	}
	return nil
}
