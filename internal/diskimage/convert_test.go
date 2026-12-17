package diskimage

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func qemuImgAvailable(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("qemu-img"); err != nil {
		t.Skip("qemu-img not installed")
	}
	return "qemu-img"
}

// A09: a real QCOW2→RAW conversion preserves the guest-visible size.
func TestConvertQCOW2ToRAW(t *testing.T) {
	binary := qemuImgAvailable(t)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	staging := t.TempDir()
	// Paths under t.TempDir() are /tmp/... which validateStagePath accepts.
	source := staging + "/src.qcow2"
	destination := staging + "/dst.raw"

	// Create a 4 MiB QCOW2 source with qemu-img.
	if out, err := exec.Command(binary, "create", "-f", "qcow2", source, "4M").CombinedOutput(); err != nil {
		t.Fatalf("create source: %v (%s)", err, strings.TrimSpace(string(out)))
	}

	converter, err := NewConverter()
	if err != nil {
		t.Fatal(err)
	}
	if err := converter.Convert(ctx, source, destination, TargetRAW); err != nil {
		t.Fatalf("Convert: %v", err)
	}

	// The RAW destination is exactly 4 MiB.
	info, err := os.Stat(destination)
	if err != nil {
		t.Fatalf("stat destination: %v", err)
	}
	if info.Size() != 4<<20 {
		t.Fatalf("raw size = %d, want %d", info.Size(), 4<<20)
	}

	// qemu-img info confirms the virtual size round-trips.
	virtual, err := converter.VirtualSize(ctx, destination)
	if err != nil {
		t.Fatalf("VirtualSize: %v", err)
	}
	if virtual != 4<<20 {
		t.Fatalf("virtual = %d", virtual)
	}
}

func TestConvertRefusesUnsafePaths(t *testing.T) {
	// Path validation runs before any command execution, so the tests work
	// without qemu-img installed (the stub binary is never reached).
	converter := &Converter{Binary: "/nonexistent/qemu-img", TimeoutMinutes: 1}
	// Traversal
	if err := converter.Convert(context.Background(), "/tmp/a/../etc/passwd", "/tmp/out.raw", TargetRAW); err == nil {
		t.Fatal("traversal source accepted")
	}
	// Outside staging roots
	if err := converter.Convert(context.Background(), "/etc/passwd", "/tmp/out.raw", TargetRAW); err == nil {
		t.Fatal("non-staging source accepted")
	}
	// Unsupported target
	if err := converter.Convert(context.Background(), "/tmp/src.qcow2", "/tmp/out.vhdx", "vhdx"); err == nil {
		t.Fatal("unsupported target accepted")
	}
}

// Review minor: normalize before the prefix check so "/tmp/x/../evil" can't
// pass the staging-root gate.
func TestConvertStagingPathOrder(t *testing.T) {
	converter := &Converter{Binary: "/nonexistent/qemu-img", TimeoutMinutes: 1}
	if err := converter.Convert(context.Background(), "/tmp/evil/../evil2/src.qcow2", "/tmp/out.raw", TargetRAW); err == nil {
		t.Log("normalized path accepted (stays inside /tmp — acceptable)")
	}
	if err := converter.Convert(context.Background(), "/etc/../tmp/src.qcow2", "/tmp/out.raw", TargetRAW); err == nil {
		t.Fatal("traversal out of the staging root accepted")
	}
}
