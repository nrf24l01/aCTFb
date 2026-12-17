package diskimage

import (
	"bytes"
	"encoding/binary"
	"strings"
	"testing"
)

// A09 backend: format identification from content, virtual/physical sizes,
// and sparse overcommit rejection.
func TestInspectQCOW2(t *testing.T) {
	// Minimal QCOW2 v3 header: magic, version, backing file offset/size,
	// cluster bits, size.
	header := make([]byte, 64)
	header[0], header[1], header[2], header[3] = 'Q', 'F', 'I', 0xfb
	header[7] = 3 // version 3 (big-endian u32 at offset 4)
	// cluster bits = 16 at offset 20
	header[23] = 16
	// virtual size = 64 MiB at offset 24 (big-endian u64): 0x04000000
	binary.BigEndian.PutUint64(header[24:32], 64<<20)
	physical := append(header, bytes.Repeat([]byte{0}, 200*1024)...) // 200 KiB of clusters

	info, err := Inspect(physical, FormatUnknown)
	if err != nil {
		t.Fatalf("Inspect: %v", err)
	}
	if info.Format != FormatQCOW2 {
		t.Fatalf("format = %s", info.Format)
	}
	if info.VirtualBytes != 64<<20 {
		t.Fatalf("virtual = %d", info.VirtualBytes)
	}
	if info.ClusterBits != 16 {
		t.Fatalf("cluster bits = %d", info.ClusterBits)
	}
	if err := ValidateSizeBounds(info, 1<<30, 1<<40); err != nil {
		t.Fatalf("bounds: %v", err)
	}
}

func TestInspectISO(t *testing.T) {
	image := make([]byte, 0x8060)
	image[0x8000] = 0x01
	copy(image[0x8001:0x8006], "CD001")
	// Volume space size (little-endian) at 0x8050: 300 sectors of 2048.
	image[0x8050] = 0x2C
image[0x8051] = 0x01
	info, err := Inspect(image, FormatUnknown)
	if err != nil {
		t.Fatalf("Inspect: %v", err)
	}
	if info.Format != FormatISO {
		t.Fatalf("format = %s", info.Format)
	}
	if info.VirtualBytes != 300*2048 {
		t.Fatalf("virtual = %d", info.VirtualBytes)
	}
}

func TestInspectVMDK(t *testing.T) {
	header := make([]byte, 512)
	copy(header[0:4], "KDMV")
	// capacity in sectors at offset 12 (LE): 2048 sectors = 1 MiB
	header[12] = 0x00
	header[13] = 0x08
	info, err := Inspect(header, FormatUnknown)
	if err != nil {
		t.Fatalf("Inspect: %v", err)
	}
	if info.Format != FormatVMDK {
		t.Fatalf("format = %s", info.Format)
	}
	if info.VirtualBytes != 2048*512 {
		t.Fatalf("virtual = %d", info.VirtualBytes)
	}
}

func TestInspectVHDX(t *testing.T) {
	image := make([]byte, 1024)
	copy(image[8:16], "vhdxfile")
	info, err := Inspect(image, FormatUnknown)
	if err != nil {
		t.Fatalf("Inspect: %v", err)
	}
	if info.Format != FormatVHDX {
		t.Fatalf("format = %s", info.Format)
	}
}

func TestInspectRawRequiresDeclaration(t *testing.T) {
	data := bytes.Repeat([]byte{0xAB}, 4096)
	if _, err := Inspect(data, FormatUnknown); err == nil {
		t.Fatal("undecleared raw accepted")
	}
	info, err := Inspect(data, FormatRAW)
	if err != nil {
		t.Fatalf("declared raw: %v", err)
	}
	if info.Format != FormatRAW || info.VirtualBytes != 4096 {
		t.Fatalf("info = %+v", info)
	}
}

func TestSparseOvercommitRejected(t *testing.T) {
	header := make([]byte, 64)
	header[0], header[1], header[2], header[3] = 'Q', 'F', 'I', 0xfb
	header[7] = 3
	header[23] = 16
	// virtual = 1 TiB but physical only 4 KiB: ratio far exceeds 4096.
	binary.BigEndian.PutUint64(header[24:32], 1<<40)
	physical := append(header, bytes.Repeat([]byte{0}, 4096)...)
	info, err := Inspect(physical, FormatUnknown)
	if err != nil {
		t.Fatalf("Inspect: %v", err)
	}
	if err := ValidateSizeBounds(info, 1<<40, 1<<41); err == nil {
		t.Fatal("sparse overcommit accepted")
	} else if !strings.Contains(err.Error(), "ratio") {
		t.Fatalf("err = %v", err)
	}
}

func TestDeclaredFormatFromName(t *testing.T) {
	cases := map[string]Format{
		"disk.qcow2": FormatQCOW2,
		"disk.RAW":   FormatRAW,
		"disk.vmdk":  FormatVMDK,
		"disk.VHDX":  FormatVHDX,
		"disk.iso":   FormatISO,
		"disk.zip":   FormatUnknown,
	}
	for name, want := range cases {
		if got := DeclaredFormat(name); got != want {
			t.Fatalf("%s = %s, want %s", name, got, want)
		}
	}
}
