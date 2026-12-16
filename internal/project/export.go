package project

import (
	"archive/zip"
	"archive/tar"
	"bytes"
)

// BuildTarArchive serializes a normalized tree as a POSIX tar archive.
func BuildTarArchive(tree map[string]CommitFile) ([]byte, error) {
	return buildTar(tree)
}

// BuildZipArchive serializes a normalized tree as a ZIP archive.
func BuildZipArchive(tree map[string]CommitFile) ([]byte, error) {
	return buildZip(tree)
}

// buildTar serializes a normalized tree as a POSIX tar archive. Entries are
// written in path order; modes carry the executable bit exactly.
func buildTar(tree map[string]CommitFile) ([]byte, error) {
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	for _, path := range sortedKeys(mapKeys(tree)) {
		file := tree[path]
		mode := int64(0o644)
		if file.Mode == "100755" {
			mode = 0o755
		}
		header := &tar.Header{
			Name: path,
			Mode: mode,
			Size: int64(len(file.Content)),
		}
		if err := tw.WriteHeader(header); err != nil {
			return nil, err
		}
		if _, err := tw.Write(file.Content); err != nil {
			return nil, err
		}
	}
	if err := tw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// buildZip serializes a normalized tree as a ZIP archive with external
// attributes carrying the unix mode.
func buildZip(tree map[string]CommitFile) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, path := range sortedKeys(mapKeys(tree)) {
		file := tree[path]
		attrs := uint32(0o644) << 16
		if file.Mode == "100755" {
			attrs = 0o755 << 16
		}
		header := &zip.FileHeader{
			Name:          path,
			Method:        zip.Deflate,
			ExternalAttrs: attrs,
		}
		writer, err := zw.CreateHeader(header)
		if err != nil {
			return nil, err
		}
		if _, err := writer.Write(file.Content); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
