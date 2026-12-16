package project

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
)

// Archive intake bounds. These are independent of the native deployment
// template limits: archive intake counts compressed bytes, expanded bytes,
// entries and nesting depth and rejects anything beyond them.
const (
	MaxArchiveCompressedBytes = 1 << 30 // 1 GiB compressed intake
	MaxArchiveExpandedBytes   = 4 << 30 // 4 GiB expanded
	MaxArchiveEntries         = 4096
	MaxArchiveNestingDepth    = 8
	MaxArchiveRatio           = 200 // expanded/compressed, guards zip bombs

	// MaxFileBytes is the per-entry expanded bound for package intake.
	MaxFileBytes = 1 << 20
)

// ErrUnsupportedFormat reports a non-normalizable intake format.
var ErrUnsupportedFormat = errors.New("project: unsupported archive format")

// normalizeEntryFile is the internal file representation during
// normalization. Mode is one of the two safe Git file modes.
type normalizeEntryFile = CommitFile

// archiveFormats lists accepted archive extensions, mapped to their content
// sniffers. RAW and other weak-identification formats are intentionally
// excluded from this layer.
var archiveFormats = map[string]bool{
	".tar": true, ".tar.gz": true, ".tgz": true, ".zip": true,
}

// DetectArchiveFormat sniffs content: a ZIP local header wins over the chosen
// extension, then gzip, then tar. An empty/short input is an error.
func DetectArchiveFormat(name string, data []byte) (string, error) {
	if len(data) >= 4 && bytes.Equal(data[:4], []byte("PK\x03\x04")) {
		return ".zip", nil
	}
	if len(data) >= 2 && bytes.Equal(data[:2], []byte{0x1f, 0x8b}) {
		if strings.HasSuffix(name, ".zip") {
			return "", fmt.Errorf("%w: gzipped content with zip extension", ErrUnsupportedFormat)
		}
		return ".tgz", nil
	}
	// tar: first header's magic at offset 257.
	if len(data) > 265 && bytes.Equal(data[257:262], []byte("ustar")) {
		return ".tar", nil
	}
	if archiveFormats[strings.ToLower(path.Ext(strings.ToLower(name)))] ||
		archiveFormats[strings.ToLower(path.Ext(name))] {
		ext := strings.ToLower(name)
		for format := range archiveFormats {
			if strings.HasSuffix(ext, format) {
				return format, nil
			}
		}
	}
	return "", fmt.Errorf("%w: %q", ErrUnsupportedFormat, name)
}

// NormalizeArchive turns TAR/TAR.GZ/TGZ/ZIP bytes into a canonical tree:
// {normalized path → file}. One wrapping directory is stripped when every
// entry shares it; harmless ./ prefixes are canonicalized; unsafe entries are
// rejected outright. Regular files with executable bits only: symlinks,
// devices, special types and .git trees never enter the tree.
func NormalizeArchive(name string, data []byte) (map[string]CommitFile, error) {
	if int64(len(data)) > MaxArchiveCompressedBytes {
		return nil, fmt.Errorf("%w: archive exceeds compressed intake bound", ErrUnsupportedFormat)
	}
	format, err := DetectArchiveFormat(name, data)
	if err != nil {
		return nil, err
	}

	var entries []rawEntry
	switch format {
	case ".zip":
		entries, err = readZip(data)
	case ".tar":
		entries, err = readTar(bytes.NewReader(data))
	case ".tgz":
		gz, gzErr := gzip.NewReader(bytes.NewReader(data))
		if gzErr != nil {
			return nil, fmt.Errorf("project: gzip: %w", gzErr)
		}
		entries, err = readTar(gz)
	default:
		return nil, ErrUnsupportedFormat
	}
	if err != nil {
		return nil, err
	}

	return buildTree(format, entries)
}

// rawEntry is one archive member before normalization.
type rawEntry struct {
	name     string
	content  []byte
	mode     uint32
	symlink  bool
	linkName string
}

// readTar reads regular files and flags unsafe member types.
func readTar(r io.Reader) ([]rawEntry, error) {
	tr := tar.NewReader(r)
	var entries []rawEntry
	var expanded int64
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("project: tar: %w", err)
		}
		if len(entries) >= MaxArchiveEntries {
			return nil, fmt.Errorf("project: archive exceeds %d entries", MaxArchiveEntries)
		}
		switch hdr.Typeflag {
		case tar.TypeReg:
			content, readErr := io.ReadAll(io.LimitReader(tr, MaxFileBytes+1))
			if readErr != nil {
				return nil, fmt.Errorf("project: tar read %q: %w", hdr.Name, readErr)
			}
			if len(content) > MaxFileBytes {
				return nil, fmt.Errorf("project: entry %q exceeds per-file bound %d", hdr.Name, MaxFileBytes)
			}
			expanded += int64(len(content))
			mode := uint32(hdr.Mode & 0o777)
			if mode&0o100 != 0 {
				mode = 0o755
			} else {
				mode = 0o644
			}
			entries = append(entries, rawEntry{name: hdr.Name, content: content, mode: mode})
		case tar.TypeSymlink, tar.TypeLink:
			entries = append(entries, rawEntry{name: hdr.Name, symlink: true, linkName: hdr.Linkname})
		case tar.TypeDir:
			// Directory entries carry no bytes and are irrelevant: the tree
			// is implied by file paths.
		case tar.TypeXHeader, tar.TypeXGlobalHeader:
			// PAX metadata is ignored.
		default:
			return nil, fmt.Errorf("project: tar entry %q has unsupported type %q", hdr.Name, string(hdr.Typeflag))
		}
	}
	if expanded > MaxArchiveExpandedBytes {
		return nil, fmt.Errorf("project: archive exceeds expanded bound %d", MaxArchiveExpandedBytes)
	}
	return entries, nil
}

// readZip reads regular files, rejecting directories' special semantics,
// encrypted entries and unsafe modes.
func readZip(data []byte) ([]rawEntry, error) {
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("project: zip: %w", err)
	}
	if len(zr.File) > MaxArchiveEntries {
		return nil, fmt.Errorf("project: archive exceeds %d entries", MaxArchiveEntries)
	}
	var entries []rawEntry
	var expanded int64
	for _, f := range zr.File {
		if f.Flags&0x1 != 0 {
			return nil, fmt.Errorf("project: zip entry %q is encrypted", f.Name)
		}
		if f.FileInfo().IsDir() {
			continue
		}
		mode := uint32(f.ExternalAttrs >> 16 & 0o777)
		if mode == 0 {
			mode = 0o644
		}
		if mode&0o100 != 0 {
			mode = 0o755
		} else {
			mode = 0o644
		}
		rc, openErr := f.Open()
		if openErr != nil {
			return nil, fmt.Errorf("project: zip open %q: %w", f.Name, openErr)
		}
		content, readErr := io.ReadAll(io.LimitReader(rc, MaxFileBytes+1))
		rc.Close()
		if readErr != nil {
			return nil, fmt.Errorf("project: zip read %q: %w", f.Name, readErr)
		}
		if len(content) > MaxFileBytes {
			return nil, fmt.Errorf("project: entry %q exceeds per-file bound %d", f.Name, MaxFileBytes)
		}
		expanded += int64(len(content))
		entries = append(entries, rawEntry{name: f.Name, content: content, mode: mode})
	}
	if expanded > MaxArchiveExpandedBytes {
		return nil, fmt.Errorf("project: archive exceeds expanded bound %d", MaxArchiveExpandedBytes)
	}
	if len(data) > 0 && expanded > MaxArchiveRatio*int64(len(data)) {
		return nil, fmt.Errorf("project: expansion ratio %d exceeds %d", expanded/int64(len(data)), MaxArchiveRatio)
	}
	return entries, nil
}

// normalizeArchivePath canonicalizes one harmless leading ./ and rejects
// absolute/Windows/traversal paths and reserved names.
func normalizeArchivePath(p string) (string, error) {
	trimmed := p
	for strings.HasPrefix(trimmed, "./") {
		trimmed = trimmed[2:]
	}
	if trimmed == "" || trimmed == "." {
		return "", fmt.Errorf("project: empty archive path %q", p)
	}
	if strings.HasPrefix(trimmed, "/") || strings.Contains(trimmed, "\\") ||
		strings.Contains(trimmed, ":/") || windowsDrive(trimmed) {
		return "", fmt.Errorf("project: absolute or Windows path %q", p)
	}
	if len(trimmed) > 255 || strings.Count(trimmed, "/") > 16 {
		return "", fmt.Errorf("project: path too deep or long %q", p)
	}
	cleaned := path.Clean(trimmed)
	if cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("project: path traversal %q", p)
	}
	segments := strings.Split(cleaned, "/")
	for _, segment := range segments {
		if segment == ".git" {
			return "", fmt.Errorf("project: .git tree %q is rejected", p)
		}
	}
	return cleaned, nil
}

// windowsDrive detects C:/ or C:\ style drive prefixes.
func windowsDrive(p string) bool {
	if len(p) < 2 {
		return false
	}
	c := p[0]
	if !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) {
		return false
	}
	return p[1] == ':'
}

// wrapperPrefix finds the single shared top directory, or "" when entries are
// already at the root. More than one top level returns "" as well.
func wrapperPrefix(paths []string) string {
	top := ""
	same := true
	for _, p := range paths {
		segments := strings.SplitN(p, "/", 2)
		if len(segments) != 2 || segments[1] == "" {
			// A top-level file: no wrapper exists.
			return ""
		}
		if top == "" {
			top = segments[0]
			continue
		}
		if segments[0] != top {
			same = false
			break
		}
	}
	if same && top != "" {
		return top
	}
	return ""
}

// buildTree normalizes entries into the canonical tree with duplicate
// detection and one-wrapper stripping.
func buildTree(format string, entries []rawEntry) (map[string]CommitFile, error) {
	tree := make(map[string]CommitFile, len(entries))
	normalized := make([]string, 0, len(entries))
	var topFiles []string
	for _, entry := range entries {
		if entry.symlink {
			return nil, fmt.Errorf("project: symlink entry %q is rejected", entry.name)
		}
		clean, err := normalizeArchivePath(entry.name)
		if err != nil {
			return nil, err
		}
		if existing, dup := tree[clean]; dup {
			if !bytes.Equal(existing.Content, entry.content) {
				return nil, fmt.Errorf("project: duplicate normalized path %q with different content", clean)
			}
			continue
		}
		mode := "100644"
		if entry.mode&0o100 != 0 {
			mode = "100755"
		}
		tree[clean] = CommitFile{Path: clean, Mode: mode, Content: entry.content}
		normalized = append(normalized, clean)
		segments := strings.SplitN(clean, "/", 2)
		if len(segments) == 1 {
			topFiles = append(topFiles, clean)
		}
	}
	if len(topFiles) == 0 && len(normalized) > 0 {
		prefix := wrapperPrefix(normalized)
		if prefix != "" {
			stripped := make(map[string]CommitFile, len(tree))
			for p, f := range tree {
				stripped[strings.TrimPrefix(p, prefix+"/")] = CommitFile{Path: strings.TrimPrefix(p, prefix+"/"), Mode: f.Mode, Content: f.Content}
			}
			tree = stripped
		}
	}
	_ = format
	return tree, nil
}
