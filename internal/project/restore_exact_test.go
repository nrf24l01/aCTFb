package project

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// Review Important 4: restoring v1 over v3 must produce a tree EQUAL to v1 —
// files added after v1 must not survive — and the recorded tree digest must
// match the committed tree.
func TestRestoreCommitReplacesTreeExactly(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openProjectTestDB(t, ctx)
	ownerID := createProjectUser(t, ctx, db)
	authz := authorization.NewAuthorizer(db)
	repoRoot := t.TempDir()
	service, err := NewService(db, authz, repoRoot)
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	owner := projectPrincipal(ownerID)

	project, err := service.CreateProject(ctx, owner, CreateProjectInput{
		Slug: "restore-exact", Name: "Restore", Kind: KindTask,
	})
	if err != nil {
		t.Fatalf("CreateProject: %v", err)
	}

	// v1: keep.txt only.
	if _, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 0,
		Paths:            []DraftPath{{Path: "keep.txt", Content: []byte("v1\n")}},
	}); err != nil {
		t.Fatalf("save v1: %v", err)
	}
	v1, err := service.Commit(ctx, owner, project.ID, CommitRequest{Note: "v1"})
	if err != nil {
		t.Fatalf("commit v1: %v", err)
	}

	// v2: modify keep.txt and add extra.txt.
	if _, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 1,
		Paths: []DraftPath{
			{Path: "keep.txt", Content: []byte("v2\n")},
			{Path: "extra.txt", Content: []byte("added later\n")},
		},
	}); err != nil {
		t.Fatalf("save v2: %v", err)
	}
	v2, err := service.Commit(ctx, owner, project.ID, CommitRequest{Note: "v2"})
	if err != nil {
		t.Fatalf("commit v2: %v", err)
	}
	_ = v2

	// Restore v1 over v2.
	restored, err := service.RestoreCommit(ctx, owner, project.ID, RestoreRequest{
		SourceCommit: v1.SHA, Note: "restore v1",
	})
	if err != nil {
		t.Fatalf("RestoreCommit: %v", err)
	}
	tree, err := service.repo.ReadTree(ctx, project.RepoName(), restored.SHA)
	if err != nil {
		t.Fatalf("read restored tree: %v", err)
	}

	// extra.txt must be GONE: restore is replacement, not a merge.
	if _, ok := tree["extra.txt"]; ok {
		t.Fatalf("restore kept extra.txt: tree = %v", treeKeys(tree))
	}
	if string(tree["keep.txt"].Content) != "v1\n" {
		t.Fatalf("keep.txt = %q, want v1 content", string(tree["keep.txt"].Content))
	}

	// The recorded digest must equal the digest of the committed tree.
	if restored.TreeDigest != treeDigest(tree) {
		t.Fatalf("recorded digest %q != committed tree digest %q", restored.TreeDigest, treeDigest(tree))
	}

	// And the new head must be exactly restorable again: diff against v1 is empty.
	diff, err := service.DiffCommits(ctx, owner, project.ID, v1.SHA, restored.SHA)
	if err != nil {
		t.Fatalf("diff: %v", err)
	}
	if len(diff) != 0 {
		t.Fatalf("restored tree differs from source: %+v", diff)
	}
}

func projectPrincipal(id uuid.UUID) authorization.Principal {
	return authorization.Principal{UserID: id}
}

var _ = strings.TrimSpace
