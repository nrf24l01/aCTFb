package diskimport

import (
	"encoding/json"
	"strings"
	"testing"
)

// A09: the CDI import path renders a bounded DataVolume from a verified
// digest, with the digest recorded as a label for provenance. Assertions run
// over the JSON form so typed maps never panic the test.
func TestCDIDataVolumeShape(t *testing.T) {
	manifest, err := CDIDataVolume("actfb-lab", "disk-import-1", ImportSource{
		Digest:       "sha256:" + strings.Repeat("ab", 32),
		Endpoint:     "http://rustfs.internal:9000/actfb/blobs/abcd",
		Format:       "qcow2",
		VirtualBytes: 2 << 30, // 2 GiB → 2048 Mi
	})
	if err != nil {
		t.Fatalf("CDIDataVolume: %v", err)
	}
	raw, _ := json.Marshal(manifest)
	document := string(raw)
	for _, expected := range []string{
		`"storage":"2048Mi"`,
		`"actfb.disk.digest":"sha256:abababababababababababababababababababababababababababababababab"`,
		`"actfb.disk.format":"qcow2"`,
		`"url":"http://rustfs.internal:9000/actfb/blobs/abcd"`,
		`"accessModes":["ReadWriteOnce"]`,
	} {
		if !strings.Contains(document, expected) {
			t.Fatalf("manifest missing %s: %s", expected, document)
		}
	}
}

func TestCDIDataVolumeRejectsUnsafe(t *testing.T) {
	cases := []struct {
		name      string
		namespace string
		dvName    string
		source    ImportSource
	}{
		{"bad digest", "lab", "dv", ImportSource{Digest: "sha256:zz", Endpoint: "http://x", VirtualBytes: 1 << 20}},
		{"traversal namespace", "lab/../x", "dv", ImportSource{Digest: "sha256:" + strings.Repeat("ab", 32), Endpoint: "http://x", VirtualBytes: 1 << 20}},
		{"bad name", "lab", "../evil", ImportSource{Digest: "sha256:" + strings.Repeat("ab", 32), Endpoint: "http://x", VirtualBytes: 1 << 20}},
		{"zero size", "lab", "dv", ImportSource{Digest: "sha256:" + strings.Repeat("ab", 32), Endpoint: "http://x", VirtualBytes: 0}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := CDIDataVolume(tc.namespace, tc.dvName, tc.source); err == nil {
				t.Fatal("unsafe input accepted")
			}
		})
	}
}
