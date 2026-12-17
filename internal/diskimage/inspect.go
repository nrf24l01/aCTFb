package diskimage

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"strings"
)

// Format identifies a disk image container from content, not extension.
type Format string

const (
	FormatQCOW2 Format = "qcow2"
	FormatRAW   Format = "raw"
	FormatVMDK  Format = "vmdk"
	FormatVHDX  Format = "vhdx"
	FormatISO   Format = "iso"
	FormatUnknown Format = "unknown"
)

// Errors.
var (
	ErrUnknownFormat   = errors.New("diskimage: format not identifiable from content")
	ErrSparseOvercommit = errors.New("diskimage: sparse-image virtual size exceeds the physical allowance")
)

// QCOW2 magic at offset 0 ("QFI\xfb").
const qcow2Magic = 0x514649fb

// Info is the measured identity of one disk image.
type Info struct {
	Format        Format
	PhysicalBytes int64
	VirtualBytes  int64
	// ClusterBits is the QCOW2 cluster exponent (0 for other formats).
	ClusterBits int
}

// headerReadBytes is the bounded header window Inspect needs (the ISO PVD
// lives at 0x8000-0x8050; QCOW2/VMDK/VHDX headers are in the first KiB).
const headerReadBytes = 0x8060

// InspectFromReader identifies one disk image from a bounded header read and
// reports the physical (stored, from the reported size) and virtual
// (guest-visible) sizes. RAW requires explicit selection because its format
// identification is weak (spec §02). The reader never buffers the whole
// image — a production disk can be terabytes (review minor).
func InspectFromReader(r io.Reader, declared Format, physicalBytes int64) (*Info, error) {
	header := make([]byte, headerReadBytes)
	read, err := io.ReadFull(r, header)
	if err != nil && err != io.ErrUnexpectedEOF {
		return nil, fmt.Errorf("diskimage: header read: %w", err)
	}
	header = header[:read]
	info, err := inspectHeader(header, declared)
	if err != nil {
		return nil, err
	}
	info.PhysicalBytes = physicalBytes
	return info, nil
}

// Inspect identifies one disk image from in-memory bytes. Convenience wrapper
// over InspectFromReader for small payloads (fixtures, test inputs).
func Inspect(data []byte, declared Format) (*Info, error) {
	info, err := InspectFromReader(bytes.NewReader(data), declared, int64(len(data)))
	if err != nil {
		return nil, err
	}
	return info, nil
}

// inspectHeader classifies the bounded header window.
func inspectHeader(data []byte, declared Format) (*Info, error) {
	info := &Info{Format: FormatUnknown, PhysicalBytes: int64(len(data))}
	if len(data) >= 8 && binary.BigEndian.Uint32(data[0:4]) == qcow2Magic {
		info.Format = FormatQCOW2
		version := binary.BigEndian.Uint32(data[4:8])
		if version < 2 || version > 3 {
			return nil, fmt.Errorf("diskimage: unsupported qcow2 version %d", version)
		}
		// Header field: virtual size at offset 24 (8 bytes big-endian).
		if len(data) >= 32 {
			info.VirtualBytes = int64(binary.BigEndian.Uint64(data[24:32]))
		}
		if len(data) >= 28 {
			info.ClusterBits = int(int32(binary.BigEndian.Uint32(data[20:24])))
		}
		if info.ClusterBits < 9 || info.ClusterBits > 21 {
			return nil, fmt.Errorf("diskimage: implausible qcow2 cluster bits %d", info.ClusterBits)
		}
		return info, nil
	}
	if len(data) >= 512 && string(data[512-0x200+0:512-0x200+4]) == "KDMV" {
		// VMDK descriptor magic "KDMV" lives at offset 0 of the sparse extent
		// header in the stream-optimized/single-file variants.
		info.Format = FormatVMDK
		// Capacity at offset 12 (4 bytes little-endian, in sectors of 512).
		if len(data) >= 16 {
			capacitySectors := binary.LittleEndian.Uint32(data[12:16])
			info.VirtualBytes = int64(capacitySectors) * 512
		}
		return info, nil
	}
	if len(data) >= 16 && strings.HasPrefix(string(data[8:16]), "vhdxfile") {
		info.Format = FormatVHDX
		// VHDX header: sequence/meta offsets follow; the virtual size lives in
		// the metadata region which requires a full parse. Report physical
		// only and let the converter measure the virtual size.
		return info, nil
	}
	if len(data) >= 0x8001 &&
		data[0x8000] == 0x01 && // Primary volume descriptor
		string(data[0x8001:0x8006]) == "CD001" {
		info.Format = FormatISO
		// ISO 9660 volume space size at PVD offset 80 (4 bytes, both-endian).
		if len(data) >= 0x8050 {
			le := binary.LittleEndian.Uint32(data[0x8050:0x8054])
			info.VirtualBytes = int64(le) * 2048
		}
		return info, nil
	}
	// RAW: accepted only when the caller declared it (weak identification).
	if declared == FormatRAW {
		info.Format = FormatRAW
		info.VirtualBytes = int64(len(data))
		return info, nil
	}
	return nil, ErrUnknownFormat
}

// ValidateSizeBounds enforces the intake contract: virtual size must be
// plausible relative to the stored bytes, and both must be within bounds.
func ValidateSizeBounds(info *Info, maxPhysical, maxVirtual int64) error {
	if info == nil {
		return ErrUnknownFormat
	}
	if info.PhysicalBytes > maxPhysical {
		return fmt.Errorf("%w: physical %d exceeds %d", ErrSparseOvercommit, info.PhysicalBytes, maxPhysical)
	}
	if info.VirtualBytes > maxVirtual {
		return fmt.Errorf("%w: virtual %d exceeds %d", ErrSparseOvercommit, info.VirtualBytes, maxVirtual)
	}
	// A sparse image claiming a much larger guest disk than its stored bytes
	// is allowed (QCOW2 is sparse by design) but absurd ratios are rejected.
	// 4096x accommodates legitimately sparse images while catching claims like
	// 1 TiB inside 4 KiB.
	if info.VirtualBytes > 0 && info.PhysicalBytes > 0 {
		ratio := info.VirtualBytes / info.PhysicalBytes
		if ratio > 4096 {
			return fmt.Errorf("%w: virtual/physical ratio %d exceeds 4096", ErrSparseOvercommit, ratio)
		}
	}
	return nil
}

// DeclaredFormat maps an upload hint to a Format; empty means auto-detect.
func DeclaredFormat(name string) Format {
	lower := strings.ToLower(name)
	switch {
	case strings.HasSuffix(lower, ".qcow2"):
		return FormatQCOW2
	case strings.HasSuffix(lower, ".raw"):
		return FormatRAW
	case strings.HasSuffix(lower, ".vmdk"):
		return FormatVMDK
	case strings.HasSuffix(lower, ".vhdx"):
		return FormatVHDX
	case strings.HasSuffix(lower, ".iso"):
		return FormatISO
	default:
		return FormatUnknown
	}
}
