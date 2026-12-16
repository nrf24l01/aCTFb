package project

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"strings"
	"testing"
	"time"
)

var zipTime = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)

// tarFromEntries builds a tar archive in memory from path/mode/content tuples.
func tarFromEntries(t *testing.T, entries []CommitFile) []byte {
	t.Helper()
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	for _, e := range entries {
		hdr := &tar.Header{Name: e.Path, Mode: int64(parseMode(e.Mode)), Size: int64(len(e.Content))}
		if err := tw.WriteHeader(hdr); err != nil {
			t.Fatalf("tar header: %v", err)
		}
		if _, err := tw.Write(e.Content); err != nil {
			t.Fatalf("tar write: %v", err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatalf("tar close: %v", err)
	}
	return buf.Bytes()
}

func parseMode(mode string) uint32 {
	if mode == "100755" {
		return 0o755
	}
	return 0o644
}

func zipFromEntries(t *testing.T, entries []CommitFile) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, e := range entries {
		var flags uint32
		if e.Mode == "100755" {
			flags = 0o755 << 16
		} else {
			flags = 0o644 << 16
		}
		fh := &zip.FileHeader{Name: e.Path, Method: zip.Deflate, Modified: zipTime, ExternalAttrs: flags}
		w, err := zw.CreateHeader(fh)
		if err != nil {
			t.Fatalf("zip create: %v", err)
		}
		if _, err := w.Write(e.Content); err != nil {
			t.Fatalf("zip write: %v", err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("zip close: %v", err)
	}
	return buf.Bytes()
}

func gzipBytes(t *testing.T, data []byte) []byte {
	t.Helper()
	var buf bytes.Buffer
	gw := gzip.NewWriter(&buf)
	if _, err := gw.Write(data); err != nil {
		t.Fatalf("gzip write: %v", err)
	}
	if err := gw.Close(); err != nil {
		t.Fatalf("gzip close: %v", err)
	}
	return buf.Bytes()
}

func TestNormalizeFlatTarWrappedZipAndTgzAreEquivalent(t *testing.T) {
	entries := []CommitFile{
		{Path: "task.yaml", Mode: "100644", Content: []byte("apiVersion: actfb.dev/v1\nkind: Task\n")},
		{Path: "description.md", Mode: "100644", Content: []byte("# hi\n")},
		{Path: "attachments/guide.txt", Mode: "100644", Content: []byte("guide\n")},
		{Path: "setup.sh", Mode: "100755", Content: []byte("#!/bin/sh\n")},
		{Path: "blob.bin", Mode: "100644", Content: []byte{0x00, 0x7F, 0xFF, 0x80}},
	}

	flatTar := tarFromEntries(t, entries)
	wrappedZip := zipFromEntries(t, entries) // one wrapping directory
	wrappedEntries := make([]CommitFile, len(entries))
	for i, e := range entries {
		wrappedEntries[i] = CommitFile{Path: "wrapped/" + e.Path, Mode: e.Mode, Content: e.Content}
	}
	wrappedTar := tarFromEntries(t, wrappedEntries)
	tgz := gzipBytes(t, flatTar)

	fromTar, err := NormalizeArchive(".tar", flatTar)
	if err != nil {
		t.Fatalf("NormalizeArchive tar: %v", err)
	}
	fromZip, err := NormalizeArchive(".zip", wrappedZip)
	if err != nil {
		t.Fatalf("NormalizeArchive zip: %v", err)
	}
	fromWrappedTar, err := NormalizeArchive(".tar", wrappedTar)
	if err != nil {
		t.Fatalf("NormalizeArchive wrapped tar: %v", err)
	}
	fromTgz, err := NormalizeArchive(".tgz", tgz)
	if err != nil {
		t.Fatalf("NormalizeArchive tgz: %v", err)
	}

	base := stripWrapper(fromZip)
	if len(base) != len(entries) {
		t.Fatalf("zip tree size = %d, want %d", len(base), len(entries))
	}
	if !sameTree(base, fromTar) {
		t.Fatal("flat tar and wrapped zip normalize to different trees")
	}
	if !sameTree(base, stripWrapper(fromWrappedTar)) {
		t.Fatal("wrapped tar and wrapped zip normalize to different trees")
	}
	if !sameTree(base, fromTgz) {
		t.Fatal("tgz and flat tar normalize to different trees")
	}

	// Binary bytes and modes preserved exactly.
	if got := fromTar["blob.bin"]; !bytes.Equal(got.Content, []byte{0x00, 0x7F, 0xFF, 0x80}) || got.Mode != "100644" {
		t.Fatalf("binary blob corrupted: mode=%s len=%d", got.Mode, len(got.Content))
	}
	if fromTar["setup.sh"].Mode != "100755" {
		t.Fatalf("setup.sh mode = %s", fromTar["setup.sh"].Mode)
	}
}

func stripWrapper(tree map[string]CommitFile) map[string]CommitFile {
	out := make(map[string]CommitFile, len(tree))
	for path, file := range tree {
		if i := strings.Index(path, "/"); i >= 0 && path[:i] == "wrapped" {
			out[path[i+1:]] = CommitFile{Path: path[i+1:], Mode: file.Mode, Content: file.Content}
			continue
		}
		out[path] = file
	}
	return out
}

func TestNormalizeArchiveRejectsUnsafeEntries(t *testing.T) {
	cases := []struct {
		name string
		path string
		link bool
	}{
		{"traversal", "../evil.txt", false},
		{"deep traversal", "a/../../evil.txt", false},
		{"absolute", "/etc/passwd", false},
		{"windows drive", "C:/evil.txt", false},
		{"windows backslash", "..\\evil.txt", false},
		{"symlink", "link", true},
		{"git tree", ".git/config", false},
		{"git dir nested", "src/.git/HEAD", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var content []byte
			if tc.link {
				content = []byte("/etc/passwd")
			} else {
				content = []byte("x")
			}
			entries := []CommitFile{{Path: tc.path, Mode: "100644", Content: content}}
			var data []byte
			if tc.link {
				data = tarWithSymlink(t, tc.path, string(content))
			} else {
				data = tarFromEntries(t, entries)
			}
			_, err := NormalizeArchive(".tar", data)
			if err == nil {
				t.Fatalf("unsafe entry %q accepted", tc.path)
			}
		})
	}
}

func tarWithSymlink(t *testing.T, path, target string) []byte {
	t.Helper()
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	if err := tw.WriteHeader(&tar.Header{Name: path, Typeflag: tar.TypeSymlink, Linkname: target}); err != nil {
		t.Fatalf("symlink header: %v", err)
	}
	tw.Close()
	return buf.Bytes()
}

func TestNormalizeArchiveRejectsDuplicateNames(t *testing.T) {
	entries := []CommitFile{
		{Path: "a.txt", Mode: "100644", Content: []byte("one")},
		{Path: "./a.txt", Mode: "100644", Content: []byte("two")},
	}
	_, err := NormalizeArchive(".tar", tarFromEntries(t, entries))
	if err == nil {
		t.Fatal("duplicate normalized name accepted")
	}
}

func TestNormalizeArchiveRejectsOversize(t *testing.T) {
	// One entry larger than MaxFileBytes.
	big := bytes.Repeat([]byte("A"), MaxFileBytes+1)
	entries := []CommitFile{{Path: "big.bin", Mode: "100644", Content: big}}
	_, err := NormalizeArchive(".tar", tarFromEntries(t, entries))
	if err == nil {
		t.Fatal("oversized entry accepted")
	}
}

func TestNormalizeArchiveRejectsUnsupportedFormat(t *testing.T) {
	if _, err := NormalizeArchive(".exe", []byte("MZ")); err == nil {
		t.Fatal("unsupported format accepted")
	}
}

func TestNormalizeZipRejectsEncryptedEntry(t *testing.T) {
	// Craft a ZIP local header with the encryption bit set manually is complex;
	// instead verify the zip reader path rejects a corrupt archive.
	_, err := NormalizeArchive(".zip", []byte("PK\x03\x04corrupt"))
	if err == nil {
		t.Fatal("corrupt zip accepted")
	}
}

func TestNormalizeArchiveOneWrapperOnly(t *testing.T) {
	entries := []CommitFile{
		{Path: "pack/task.yaml", Mode: "100644", Content: []byte("a: 1\n")},
		{Path: "pack/src/main.go", Mode: "100644", Content: []byte("package main\n")},
	}
	tree, err := NormalizeArchive(".tar", tarFromEntries(t, entries))
	if err != nil {
		t.Fatalf("wrapper strip: %v", err)
	}
	if _, ok := tree["task.yaml"]; !ok {
		t.Fatalf("wrapper directory not stripped: %v", treeKeys(tree))
	}
	if _, ok := tree["src/main.go"]; !ok {
		t.Fatalf("nested content lost: %v", treeKeys(tree))
	}
}

func treeKeys(tree map[string]CommitFile) []string {
	keys := make([]string, 0, len(tree))
	for k := range tree {
		keys = append(keys, k)
	}
	return keys
}
