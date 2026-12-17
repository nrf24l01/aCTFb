package backup

import (
	"context"
	"strings"
	"testing"
)

// fakeQuery is a scripted reachability source.
type fakeQuery struct {
	reasons map[string][]string
}

func (f fakeQuery) LiveReferenceReasons(ctx context.Context, digest string) ([]string, error) {
	return f.reasons[digest], nil
}

// A21: GC dry run retains every live dependency and marks only orphans.
func TestGCDryRunRetainsLiveDependencies(t *testing.T) {
	live := "sha256:" + strings.Repeat("aa", 32)
	pinned := "sha256:" + strings.Repeat("bb", 32)
	orphan := "sha256:" + strings.Repeat("cc", 32)
	query := fakeQuery{reasons: map[string][]string{
		live:   {"release:1", "binding:board-x"},
		pinned: {"pinned-run:r-1"},
	}}
	results, err := GCDryRun(context.Background(), query, []string{live, pinned, orphan})
	if err != nil {
		t.Fatalf("GCDryRun: %v", err)
	}
	if len(results) != 3 {
		t.Fatalf("results = %d", len(results))
	}
	for _, result := range results {
		switch result.Digest {
		case live, pinned:
			if result.Candidate {
				t.Fatalf("live dependency %s marked as GC candidate", short(result.Digest))
			}
			if len(result.Reasons) == 0 {
				t.Fatalf("live dependency %s has no retention reason", short(result.Digest))
			}
		case orphan:
			if !result.Candidate {
				t.Fatal("orphan not marked as candidate")
			}
		}
	}
}

func TestGCDryRunRejectsMalformedDigest(t *testing.T) {
	query := fakeQuery{reasons: map[string][]string{}}
	if _, err := GCDryRun(context.Background(), query, []string{"sha256:zz"}); err == nil {
		t.Fatal("malformed digest accepted")
	}
}

// A21: the restore manifest must be internally consistent — releases exist in
// the restored Git history and digests are well-formed.
func TestVerifyRestoreManifest(t *testing.T) {
	head := strings.Repeat("ab", 20)
	manifest := RestoreManifest{
		ProjectID: "p-1",
		RepoID:    "r-1",
		Heads:     []string{head},
		Releases:  []string{head},
		Digests:   []string{"sha256:" + strings.Repeat("cc", 32)},
	}
	if err := VerifyRestoreManifest(manifest, []string{head}); err != nil {
		t.Fatalf("consistent manifest rejected: %v", err)
	}

	missing := manifest
	missing.Releases = []string{strings.Repeat("ee", 20)}
	if err := VerifyRestoreManifest(missing, []string{head}); err == nil {
		t.Fatal("release missing from restored history accepted")
	}

	badDigest := manifest
	badDigest.Digests = []string{"sha256:zz"}
	if err := VerifyRestoreManifest(badDigest, []string{head}); err == nil {
		t.Fatal("malformed artifact digest accepted")
	}

	noRefs := manifest
	if err := VerifyRestoreManifest(noRefs, nil); err == nil {
		t.Fatal("empty restored repository accepted")
	}
}
