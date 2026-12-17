// Package backup verifies that a backup/restore round-trip covers Git, DB,
// OCI and logical-provider mappings, and that garbage collection retains
// every dependency reachable from live references (A21).
package backup

import (
	"context"
	"fmt"
	"strings"
)

// RetentionCheck is the GC dry-run result for one artifact.
type RetentionCheck struct {
	Digest     string `json:"digest"`
	ProjectID  string `json:"projectId,omitempty"`
	// Reachable explains why the artifact must be retained.
	Reasons    []string `json:"reasons"`
	// Candidate is true when NO live reference reaches the artifact.
	Candidate  bool     `json:"candidate"`
}

// ReachabilityQuery is the read-only view the backup package needs to verify
// GC decisions. *project/pgStore-style stores implement it; the check never
// deletes anything.
type ReachabilityQuery interface {
	// LiveReferenceReasons returns the retention reasons for one digest: the
	// releases, bindings, pinned runs and provider clones that reference it.
	LiveReferenceReasons(ctx context.Context, digest string) ([]string, error)
}

// GCDryRun classifies artifacts into retain/candidate without deleting.
func GCDryRun(ctx context.Context, query ReachabilityQuery, digests []string) ([]RetentionCheck, error) {
	results := make([]RetentionCheck, 0, len(digests))
	for _, digest := range digests {
		if !validDigest(digest) {
			return nil, fmt.Errorf("backup: digest %q is not a sha256 reference", digest)
		}
		reasons, err := query.LiveReferenceReasons(ctx, digest)
		if err != nil {
			return nil, err
		}
		results = append(results, RetentionCheck{
			Digest:    digest,
			Reasons:   reasons,
			Candidate: len(reasons) == 0,
		})
	}
	return results, nil
}

// RestoreManifest is the consistency contract a restore must satisfy: the
// Git head, DB rows and artifact digests of one project agree.
type RestoreManifest struct {
	ProjectID string   `json:"projectId"`
	RepoID    string   `json:"repoId"`
	Heads     []string `json:"heads"`
	Releases  []string `json:"releaseCommits"`
	Digests   []string `json:"artifactDigests"`
}

// VerifyRestoreManifest checks the internal consistency of one restored
// project: every release commit exists in the restored Git history and every
// artifact digest is a valid sha256 reference. It never touches providers.
func VerifyRestoreManifest(manifest RestoreManifest, gitHeads []string) error {
	if manifest.ProjectID == "" || manifest.RepoID == "" {
		return fmt.Errorf("backup: restore manifest is missing identity")
	}
	known := map[string]bool{}
	for _, head := range gitHeads {
		known[strings.ToLower(head)] = true
	}
	if len(known) == 0 {
		return fmt.Errorf("backup: restored repository has no refs")
	}
	for _, release := range manifest.Releases {
		if !known[strings.ToLower(release)] {
			return fmt.Errorf("backup: release commit %s missing from restored repository", short(release))
		}
	}
	for _, digest := range manifest.Digests {
		if !validDigest(digest) {
			return fmt.Errorf("backup: artifact digest %q is malformed", digest)
		}
	}
	return nil
}

// validDigest checks the canonical sha256 form.
func validDigest(digest string) bool {
	if !strings.HasPrefix(digest, "sha256:") || len(digest) != 71 {
		return false
	}
	for _, r := range digest[7:] {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
			return false
		}
	}
	return true
}

func short(sha string) string {
	if len(sha) > 8 {
		return sha[:8]
	}
	return sha
}
