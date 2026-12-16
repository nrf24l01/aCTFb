package project

import (
	"strings"
	"time"

	"github.com/google/uuid"
)

// Domain types for authoring projects. A Project owns a private bare Git
// repository, one shared draft, an access scope and numbered releases.
// Git is the canonical committed tree; the draft is a workspace.

// ProjectKind is the grammar family of a project.
type ProjectKind string

const (
	KindTask          ProjectKind = "TASK"
	KindPentest       ProjectKind = "PENTEST"
	KindAttackDefense ProjectKind = "ATTACK_DEFENSE"
	KindEnvironment   ProjectKind = "ENVIRONMENT"
	KindComponent     ProjectKind = "COMPONENT"
	KindTestSuite     ProjectKind = "TEST_SUITE"
)

// AccessScope controls who may discover a project beyond its owner.
type AccessScope string

const (
	ScopePrivate         AccessScope = "PRIVATE"
	ScopeBoardGroup      AccessScope = "BOARD_GROUP"
	ScopePlatformLibrary AccessScope = "PLATFORM_LIBRARY"
)

// GrantLevel orders from least to most privileged. USE never reads source.
type GrantLevel string

const (
	GrantUse        GrantLevel = "USE"
	GrantReadSource GrantLevel = "READ_SOURCE"
	GrantEdit       GrantLevel = "EDIT"
	GrantPublish    GrantLevel = "PUBLISH"
)

// grantRank ranks levels for comparisons; higher wins.
func grantRank(level GrantLevel) int {
	switch level {
	case GrantUse:
		return 1
	case GrantReadSource:
		return 2
	case GrantEdit:
		return 3
	case GrantPublish:
		return 4
	}
	return 0
}

// Project is one authoring project row.
type Project struct {
	ID          uuid.UUID   `json:"id"`
	OwnerID     uuid.UUID   `json:"ownerId"`
	Slug        string      `json:"slug"`
	Name        string      `json:"name"`
	Kind        ProjectKind `json:"kind"`
	AccessScope AccessScope `json:"accessScope"`
	Description string      `json:"description"`
	RepoPath    string      `json:"-"`
	CreatedAt   time.Time   `json:"createdAt"`
	UpdatedAt   time.Time   `json:"updatedAt"`
	ArchivedAt  *time.Time  `json:"archivedAt,omitempty"`
}

// RepoName is the bare repository name for this project (slug + short id).
func (p *Project) RepoName() string {
	id := strings.ReplaceAll(p.ID.String(), "-", "")
	return p.Slug + "-" + id[:8]
}

// DraftPath is one changed path in a draft save or autosave. Mode defaults to
// 100644; Content is the full new file bytes. Delete is expressed by
// including the path with Deleted=true.
type DraftPath struct {
	Path    string `json:"path"`
	Mode    string `json:"mode,omitempty"`
	Content []byte `json:"-"`
	Deleted bool   `json:"deleted,omitempty"`
}

// Draft is the shared active draft of one project with its monotonic CAS
// revision.
type Draft struct {
	ProjectID uuid.UUID   `json:"projectId"`
	Revision  int64       `json:"revision"`
	Paths     []DraftPath `json:"-"`
	UpdatedBy uuid.UUID   `json:"updatedBy,omitempty"`
	UpdatedAt time.Time   `json:"updatedAt"`
}

// Tree maps the draft paths to commit files (defaults applied).
func (d *Draft) Tree() map[string]CommitFile {
	tree := make(map[string]CommitFile, len(d.Paths))
	for _, path := range d.Paths {
		if path.Deleted {
			continue
		}
		mode := path.Mode
		if mode == "" {
			mode = "100644"
		}
		tree[path.Path] = CommitFile{Path: path.Path, Mode: mode, Content: path.Content}
	}
	return tree
}

// SaveDraftInput carries the expected revision and changed paths.
type SaveDraftInput struct {
	ExpectedRevision int64
	Paths            []DraftPath
}

// CommitRequest commits the current draft.
type CommitRequest struct {
	Note string `json:"note"`
}

// CommitRecord is one committed revision of a project.
type CommitRecord struct {
	SHA        string    `json:"sha"`
	Note       string    `json:"note"`
	TreeDigest string    `json:"treeDigest"`
	AuthorID   uuid.UUID `json:"authorId,omitempty"`
	CreatedAt  time.Time `json:"createdAt"`
}

// DiffEntry is one path-level difference between two commits.
type DiffEntry struct {
	Path   string `json:"path"`
	Status string `json:"status"` // added | modified | deleted
	Old    string `json:"-"`
	New    string `json:"-"`
}

// RestoreRequest creates a new commit from an old commit's tree.
type RestoreRequest struct {
	SourceCommit string `json:"sourceCommit"`
	Note         string `json:"note"`
}

// PublishRequest publishes one commit as an immutable release.
type PublishRequest struct {
	CommitSHA string `json:"commitSha"`
	Notes     string `json:"notes,omitempty"`
}

// Release is one immutable numbered release.
type Release struct {
	ID          uuid.UUID `json:"id"`
	ProjectID   uuid.UUID `json:"projectId"`
	Version     int       `json:"version"`
	CommitSHA   string    `json:"commitSha"`
	Notes       string    `json:"notes,omitempty"`
	PublishedAt time.Time `json:"publishedAt"`
}

// AutosaveInput stores one bounded recoverable worktree revision.
type AutosaveInput struct {
	Paths []DraftPath `json:"-"`
	Note  string      `json:"note"`
}

// Autosave is the recoverable autosave object.
type Autosave struct {
	Paths     []DraftPath `json:"-"`
	Note      string      `json:"note"`
	UpdatedAt time.Time   `json:"updatedAt"`
}

// ExportFormat selects the export container format.
type ExportFormat string

const (
	ExportFormatTar ExportFormat = "tar"
	ExportFormatZip ExportFormat = "zip"
)

// StagedImport is one analyzed package held server-side between the analyze
// and apply steps. The plan hash proves the reviewer saw exactly this plan.
type StagedImport struct {
	ID        uuid.UUID
	PlanHash  string
	Tree      map[string]CommitFile
	ExpiresAt time.Time
}
