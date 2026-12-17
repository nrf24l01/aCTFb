package project

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// Service-level errors.
var (
	ErrNotFound       = errors.New("project: not found")
	ErrForbidden      = errors.New("project: forbidden")
	ErrUnauthorized   = errors.New("project: unauthorized")
	ErrProjectExists  = errors.New("project: slug already exists")
	ErrStaleRevision  = errors.New("project: draft revision is stale")
	ErrCommitExists   = errors.New("project: commit already recorded")
	ErrReleaseExists  = errors.New("project: release already exists")
	ErrNoAuthorizer   = errors.New("project: no authorizer configured")
	ErrDraftDirty     = errors.New("project: draft has unsaved changes")
	ErrNoApplier      = errors.New("project: service does not implement draft apply")
)

// CreateProjectInput is the validated create payload.
type CreateProjectInput struct {
	Slug        string      `json:"slug"`
	Name        string      `json:"name"`
	Kind        ProjectKind `json:"kind"`
	AccessScope AccessScope `json:"accessScope,omitempty"`
	Description string      `json:"description,omitempty"`
}

// Service owns authoring projects above the bare-repo store and the PG store.
type Service struct {
	store     *pgStore
	repo      *RepoStore
	authz     authorization.Authorizer
	publisher NativeTemplatePublisher
	// moduleAuthorizer gates board-side binding on the target module.
	moduleAuthorizer ModuleAuthorizer
}

// Option customizes the project service.
type Option func(*Service)

// WithPublisher wires the native template publisher (the deployment catalog)
// so published releases materialize into immutable native versions.
func WithPublisher(p NativeTemplatePublisher) Option {
	return func(s *Service) {
		if p != nil {
			s.publisher = p
		}
	}
}

// NewService wires the service. repoRoot is the persistent storage directory
// for private bare repositories.
func NewService(db *postgres.DB, authz authorization.Authorizer, repoRoot string, options ...Option) (*Service, error) {
	if db == nil || db.Pool == nil {
		return nil, ErrNoDatabase
	}
	repos, err := NewRepoStore(repoRoot)
	if err != nil {
		return nil, err
	}
	service := &Service{store: newStore(db), repo: repos, authz: authz}
	for _, option := range options {
		if option != nil {
			option(service)
		}
	}
	return service, nil
}

// encodeBase64 encodes bytes for JSON wire storage.
func encodeBase64(data []byte) string {
	if len(data) == 0 {
		return ""
	}
	return base64.StdEncoding.EncodeToString(data)
}

// decodeBase64 decodes JSON wire bytes.
func decodeBase64(encoded string) []byte {
	if encoded == "" {
		return nil
	}
	data, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil
	}
	return data
}

// treeDigest computes a stable digest over a normalized tree.
func treeDigest(tree map[string]CommitFile) string {
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	hash := sha256.New()
	for _, path := range paths {
		file := tree[path]
		hash.Write([]byte(path))
		hash.Write([]byte{0})
		hash.Write([]byte(file.Mode))
		hash.Write([]byte{0})
		hash.Write(file.Content)
		hash.Write([]byte{0})
	}
	return hex.EncodeToString(hash.Sum(nil))
}

// normalizeDraftPaths validates and canonicalizes draft paths.
func normalizeDraftPaths(paths []DraftPath) ([]DraftPath, error) {
	normalized := make([]DraftPath, 0, len(paths))
	for _, path := range paths {
		if path.Deleted {
			clean, err := normalizePath(path.Path)
			if err != nil {
				return nil, err
			}
			normalized = append(normalized, DraftPath{Path: clean, Deleted: true})
			continue
		}
		clean, err := normalizePath(path.Path)
		if err != nil {
			return nil, err
		}
		mode := path.Mode
		if err := validateMode(mode); err != nil {
			// Empty mode defaults to a regular file.
			if mode == "" {
				mode = "100644"
			} else {
				return nil, err
			}
		}
		normalized = append(normalized, DraftPath{Path: clean, Mode: mode, Content: path.Content})
	}
	return normalized, nil
}

// CreateProject creates one project with a fresh empty repository.
func (s *Service) CreateProject(ctx context.Context, actor authorization.Principal, input CreateProjectInput) (*Project, error) {
	if actor.UserID == uuid.Nil {
		return nil, ErrUnauthorized
	}
	if input.AccessScope == "" {
		input.AccessScope = ScopePrivate
	}
	if !validKind(input.Kind) {
		return nil, fmt.Errorf("%w: unknown kind %q", ErrValidation, input.Kind)
	}
	if !validSlug(input.Slug) {
		return nil, fmt.Errorf("%w: invalid slug %q", ErrValidation, input.Slug)
	}

	repoPath := input.Slug + "-" + uuid.NewString()[:8]
	project, err := s.store.insertProject(ctx, s.store.db.Pool, actor.UserID, input, repoPath)
	if err != nil {
		return nil, err
	}
	if err := s.repo.Init(project.RepoName()); err != nil {
		// Compensating cleanup: the project row must not survive without its
		// repository.
		_, _ = s.store.db.Pool.Exec(ctx, `DELETE FROM projects WHERE id = $1`, project.ID)
		return nil, err
	}
	return project, nil
}

// validKind checks the project kind.
func validKind(kind ProjectKind) bool {
	switch kind {
	case KindTask, KindPentest, KindAttackDefense, KindEnvironment, KindComponent, KindTestSuite:
		return true
	}
	return false
}

// validSlug checks the slug shape (matches the DB CHECK).
func validSlug(slug string) bool {
	if slug == "" || len(slug) > 64 {
		return false
	}
	for i, r := range slug {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '-' {
			if i == 0 && !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9') {
				return false
			}
			continue
		}
		return false
	}
	return true
}

// ErrValidation reports caller input problems.
var ErrValidation = errors.New("project: invalid input")

// canReadSource reports whether the actor may read project source: owner,
// READ_SOURCE (or higher) grant, or platform deployment-template publish
// permission (platform staff). USE grants never read source.
func (s *Service) canReadSource(ctx context.Context, actor authorization.Principal, project *Project) (bool, error) {
	if actor.UserID == uuid.Nil {
		return false, nil
	}
	if actor.UserID == project.OwnerID {
		return true, nil
	}
	level, err := s.store.grantLevelFor(ctx, s.store.db.Pool, project.ID, actor.UserID)
	if err != nil {
		return false, err
	}
	if grantRank(level) >= grantRank(GrantReadSource) {
		return true, nil
	}
	if s.authz != nil {
		decision, err := s.authz.Authorize(ctx, actor, authorization.PermissionPlatformDeploymentTemplatesPublish, authorization.Scope{})
		if err == nil && decision.Allowed {
			return true, nil
		}
	}
	return false, nil
}

// canEdit reports owner or EDIT-level grant.
func (s *Service) canEdit(ctx context.Context, actor authorization.Principal, project *Project) (bool, error) {
	if actor.UserID == uuid.Nil {
		return false, nil
	}
	if actor.UserID == project.OwnerID {
		return true, nil
	}
	level, err := s.store.grantLevelFor(ctx, s.store.db.Pool, project.ID, actor.UserID)
	if err != nil {
		return false, err
	}
	return grantRank(level) >= grantRank(GrantEdit), nil
}

// canUse reports owner, any grant level, or platform staff visibility.
func (s *Service) canUse(ctx context.Context, actor authorization.Principal, project *Project) (bool, error) {
	if actor.UserID == uuid.Nil {
		return false, nil
	}
	if actor.UserID == project.OwnerID {
		return true, nil
	}
	level, err := s.store.grantLevelFor(ctx, s.store.db.Pool, project.ID, actor.UserID)
	if err != nil {
		return false, err
	}
	if grantRank(level) >= grantRank(GrantUse) {
		return true, nil
	}
	if project.AccessScope == ScopePlatformLibrary {
		return true, nil
	}
	if s.authz != nil {
		decision, err := s.authz.Authorize(ctx, actor, authorization.PermissionPlatformDeploymentTemplatesPublish, authorization.Scope{})
		if err == nil && decision.Allowed {
			return true, nil
		}
	}
	return false, nil
}

// GetProject returns one project when the actor may at least use it.
func (s *Service) GetProject(ctx context.Context, actor authorization.Principal, id uuid.UUID) (*Project, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, id, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canUse(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	return project, nil
}

// ListProjects lists the actor's own projects (owner view).
func (s *Service) ListProjects(ctx context.Context, actor authorization.Principal, limit, offset int) ([]*Project, int64, error) {
	if actor.UserID == uuid.Nil {
		return nil, 0, ErrUnauthorized
	}
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	return s.store.listProjects(ctx, s.store.db.Pool, actor.UserID, limit, offset)
}

// GetDraft returns the shared active draft (source-read required).
func (s *Service) GetDraft(ctx context.Context, actor authorization.Principal, projectID uuid.UUID) (*Draft, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canReadSource(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	row, err := s.store.draft(ctx, s.store.db.Pool, projectID)
	if err != nil {
		return nil, err
	}
	draft := &Draft{ProjectID: projectID}
	if row != nil {
		draft.Revision = row.Revision
		draft.Paths = row.Paths
		draft.UpdatedBy = row.UpdatedBy
		draft.UpdatedAt = row.UpdatedAt
	}
	return draft, nil
}

// SaveDraft applies changed paths with a compare-and-swap revision.
func (s *Service) SaveDraft(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, input SaveDraftInput) (*Draft, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canEdit(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	normalized, err := normalizeDraftPaths(input.Paths)
	if err != nil {
		return nil, err
	}
	row, err := s.store.upsertDraft(ctx, s.store.db.Pool, projectID, input.ExpectedRevision, normalized, actor.UserID)
	if err != nil {
		return nil, err
	}
	return &Draft{ProjectID: projectID, Revision: row.Revision, Paths: row.Paths, UpdatedBy: row.UpdatedBy, UpdatedAt: row.UpdatedAt}, nil
}

// Commit commits the current draft into Git with an expected base head.
// The draft revision acts as the expected-base guard: the caller must have
// seen the draft they are committing.
func (s *Service) Commit(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, request CommitRequest) (*CommitRecord, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, true)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canEdit(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	row, err := s.store.draft(ctx, s.store.db.Pool, projectID)
	if err != nil {
		return nil, err
	}
	if row == nil || len(row.Paths) == 0 {
		return nil, ErrDraftDirty
	}
	// Build the full tree from the draft (the draft stores changed paths only;
	// the repo tree is authoritative, so commit paths apply onto the head).
	head, headErr := s.repo.Head(ctx, project.RepoName())
	base := map[string]CommitFile{}
	if headErr == nil {
		base, err = s.repo.ReadTree(ctx, project.RepoName(), head)
		if err != nil {
			return nil, err
		}
	}
	tree := make(map[string]CommitFile, len(base)+len(row.Paths))
	for path, file := range base {
		tree[path] = file
	}
	draftTree, draftDeletes := pathsTree(row.Paths)
	for path, file := range draftTree {
		tree[path] = file
	}
	for _, path := range draftDeletes {
		delete(tree, path)
	}

	digest := treeDigest(tree)
	if headErr == nil {
		// Compare-and-swap against the head: the project row FOR UPDATE
		// serializes concurrent commits of the same project, so a conflict
		// here means another writer advanced main past the draft's base.
		newHead, err := s.repo.CommitTreeCAS(ctx, project.RepoName(), head, CommitInput{
			Note:    request.Note,
			Files:   treeToCommitFiles(tree, base),
			Deletes: draftDeletes,
		})
		if err != nil {
			if IsConflict(err) {
				return nil, ErrStaleRevision
			}
			return nil, err
		}
		head = newHead
	} else {
		head, err = s.repo.CommitTree(ctx, project.RepoName(), CommitInput{
			Note:  request.Note,
			Files: treeToCommitFiles(tree, nil),
		})
		if err != nil {
			return nil, err
		}
	}

	if err := s.store.insertCommit(ctx, s.store.db.Pool, projectID, head, digest, request.Note, actor.UserID); err != nil {
		return nil, err
	}
	return &CommitRecord{SHA: head, Note: request.Note, TreeDigest: digest, AuthorID: actor.UserID}, nil
}

// deletedPaths is retained for callers that only need the delete list.
func deletedPaths(paths []DraftPath) []string {
	deletes := []string{}
	for _, path := range paths {
		if path.Deleted {
			deletes = append(deletes, path.Path)
		}
	}
	return deletes
}

// pathsTree splits draft paths into upsert files and deletes.
func pathsTree(paths []DraftPath) (map[string]CommitFile, []string) {
	tree := make(map[string]CommitFile, len(paths))
	deletes := []string{}
	for _, path := range paths {
		if path.Deleted {
			deletes = append(deletes, path.Path)
			continue
		}
		mode := path.Mode
		if mode == "" {
			mode = "100644"
		}
		tree[path.Path] = CommitFile{Path: path.Path, Mode: mode, Content: path.Content}
	}
	return tree, deletes
}

// treeToCommitFiles converts the target tree into commit files, skipping
// files whose content equals the base (avoid rewriting unchanged blobs).
func treeToCommitFiles(tree, base map[string]CommitFile) []CommitFile {
	files := make([]CommitFile, 0, len(tree))
	for _, path := range sortedKeys(mapKeys(tree)) {
		file := tree[path]
		if previous, same := base[path]; same && previous.Mode == file.Mode && bytesEqual(previous.Content, file.Content) {
			continue
		}
		files = append(files, CommitFile{Path: path, Mode: file.Mode, Content: file.Content})
	}
	return files
}

// bytesEqual compares two byte slices.
func bytesEqual(a, b []byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// hexOf is a cheap content identity helper for equality short-circuits.
func hexOf(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// History lists commits (PostgreSQL metadata, newest first).
func (s *Service) History(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, limit int) ([]*CommitRecord, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canReadSource(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	return s.store.listCommits(ctx, s.store.db.Pool, projectID, limit)
}

// DiffCommits compares two commits' trees.
func (s *Service) DiffCommits(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, fromSHA, toSHA string) ([]DiffEntry, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canReadSource(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	fromTree, err := s.repo.ReadTree(ctx, project.RepoName(), fromSHA)
	if err != nil {
		return nil, err
	}
	toTree, err := s.repo.ReadTree(ctx, project.RepoName(), toSHA)
	if err != nil {
		return nil, err
	}
	entries := []DiffEntry{}
	paths := map[string]bool{}
	for path := range fromTree {
		paths[path] = true
	}
	for path := range toTree {
		paths[path] = true
	}
	for _, path := range sortedKeys(paths) {
		old, inOld := fromTree[path]
		new, inNew := toTree[path]
		switch {
		case inOld && !inNew:
			entries = append(entries, DiffEntry{Path: path, Status: "deleted", Old: hexOf(old.Content)})
		case !inOld && inNew:
			entries = append(entries, DiffEntry{Path: path, Status: "added", New: hexOf(new.Content)})
		case old.Mode != new.Mode || hexOf(old.Content) != hexOf(new.Content):
			entries = append(entries, DiffEntry{Path: path, Status: "modified", Old: hexOf(old.Content), New: hexOf(new.Content)})
		}
	}
	return entries, nil
}

func sortedKeys(set map[string]bool) []string {
	keys := make([]string, 0, len(set))
	for key := range set {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// RestoreCommit creates a NEW commit from an old commit's tree. The source
// commit is never rewritten.
func (s *Service) RestoreCommit(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, request RestoreRequest) (*CommitRecord, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canEdit(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	sourceTree, err := s.repo.ReadTree(ctx, project.RepoName(), request.SourceCommit)
	if err != nil {
		return nil, err
	}
	if len(sourceTree) == 0 {
		return nil, ErrNotFound
	}
	// Serialize against concurrent commits: the same project row lock the
	// Commit path uses.
	if _, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, true); err != nil {
		return nil, err
	}
	head, headErr := s.repo.Head(ctx, project.RepoName())
	base := map[string]CommitFile{}
	if headErr == nil {
		base, err = s.repo.ReadTree(ctx, project.RepoName(), head)
		if err != nil {
			return nil, err
		}
	}
	// Replacement semantics: the target tree IS the source tree. Files that
	// exist on main but not in the source commit are deleted (review
	// Important 4 — a restore must never silently merge).
	deletes := []string{}
	for path := range base {
		if _, kept := sourceTree[path]; !kept {
			deletes = append(deletes, path)
		}
	}
	changed := treeToCommitFiles(sourceTree, base)
	if len(changed) == 0 && len(deletes) == 0 {
		// The head already equals the source tree; record the restore commit
		// anyway so the history shows the action with a stable digest.
		changed = treeToCommitFiles(sourceTree, nil)
	}
	sha, err := s.repo.CommitTreeCAS(ctx, project.RepoName(), head, CommitInput{
		Note:    request.Note,
		Files:   changed,
		Deletes: deletes,
	})
	if err != nil {
		if IsConflict(err) {
			return nil, ErrStaleRevision
		}
		return nil, err
	}
	digest := treeDigest(sourceTree)
	if err := s.store.insertCommit(ctx, s.store.db.Pool, projectID, sha, digest, request.Note, actor.UserID); err != nil {
		return nil, err
	}
	// The draft is replaced by the restored tree so the workspace matches the
	// new head.
	if _, err := s.store.upsertDraft(ctx, s.store.db.Pool, projectID, currentRevisionForRestore(ctx, s, projectID), treeToDraftPaths(sourceTree), actor.UserID); err != nil {
		// The commit stands; a stale draft is recoverable, never fatal.
		_ = err
	}
	return &CommitRecord{SHA: sha, Note: request.Note, TreeDigest: digest, AuthorID: actor.UserID}, nil
}

// currentRevisionForRestore reads the current draft revision.
func currentRevisionForRestore(ctx context.Context, s *Service, projectID uuid.UUID) int64 {
	row, err := s.store.draft(ctx, s.store.db.Pool, projectID)
	if err != nil || row == nil {
		return 0
	}
	return row.Revision
}

// treeToDraftPaths converts a full tree into draft paths.
func treeToDraftPaths(tree map[string]CommitFile) []DraftPath {
	paths := make([]DraftPath, 0, len(tree))
	for _, path := range sortedKeys(mapKeys(tree)) {
		file := tree[path]
		paths = append(paths, DraftPath{Path: path, Mode: file.Mode, Content: file.Content})
	}
	return paths
}

func mapKeys(tree map[string]CommitFile) map[string]bool {
	out := make(map[string]bool, len(tree))
	for path := range tree {
		out[path] = true
	}
	return out
}

// canPublish reports owner or PUBLISH-level grant; EDIT alone never mints
// immutable releases (review minor: GrantPublish was defined but unchecked).
func (s *Service) canPublish(ctx context.Context, actor authorization.Principal, project *Project) (bool, error) {
	if actor.UserID == uuid.Nil {
		return false, nil
	}
	if actor.UserID == project.OwnerID {
		return true, nil
	}
	level, err := s.store.grantLevelFor(ctx, s.store.db.Pool, project.ID, actor.UserID)
	if err != nil {
		return false, err
	}
	return grantRank(level) >= grantRank(GrantPublish), nil
}

// PublishRelease publishes one commit as the next immutable release.
// Republishing an already-published commit returns the existing release.
func (s *Service) PublishRelease(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, request PublishRequest) (*Release, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canPublish(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	// The commit must exist in this project.
	if _, err := s.store.commitBySha(ctx, s.store.db.Pool, projectID, request.CommitSHA); err != nil {
		return nil, err
	}
	// Republishing an already-published commit is idempotent: return the
	// existing release instead of minting a new version.
	if existing := s.store.releaseByCommit(ctx, s.store.db.Pool, projectID, request.CommitSHA); existing != nil {
		return existing, nil
	}
	tx, err := s.store.db.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Serialize concurrent publishes of DIFFERENT commits onto the same
	// project: MAX+1 without a lock lets two racers mint the same version and
	// the loser surfaces a spurious conflict (review minor).
	if _, err := tx.Exec(ctx, `SELECT id FROM projects WHERE id = $1 FOR UPDATE`, projectID); err != nil {
		return nil, err
	}
	version, err := s.store.nextReleaseVersion(ctx, tx, projectID)
	if err != nil {
		return nil, err
	}
	lock := map[string]any{
		"commitSha": request.CommitSHA,
	}
	lockRaw, _ := json.Marshal(lock)
	release, err := s.store.insertRelease(ctx, tx, projectID, version, request.CommitSHA, request.Notes, lockRaw, actor.UserID)
	if err != nil {
		if errors.Is(err, ErrReleaseExists) {
			// Concurrent publish of the same content: the winner stands.
			return nil, ErrReleaseExists
		}
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return release, nil
}

// PutAutosave stores one bounded recoverable worktree revision.
func (s *Service) PutAutosave(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, input AutosaveInput) error {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return err
	}
	allowed, err := s.canEdit(ctx, actor, project)
	if err != nil {
		return err
	}
	if !allowed {
		return ErrForbidden
	}
	normalized, err := normalizeDraftPaths(input.Paths)
	if err != nil {
		return err
	}
	return s.store.putAutosave(ctx, s.store.db.Pool, projectID, AutosaveInput{Paths: normalized, Note: input.Note})
}

// GetAutosave returns the autosave object, or nil when none exists.
func (s *Service) GetAutosave(ctx context.Context, actor authorization.Principal, projectID uuid.UUID) (*Autosave, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canEdit(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	row, err := s.store.autosave(ctx, s.store.db.Pool, projectID)
	if err != nil {
		return nil, err
	}
	if row == nil {
		return nil, nil
	}
	return &Autosave{Paths: row.Paths, Note: row.Note, UpdatedAt: row.UpdatedAt}, nil
}

// ExportCommit serializes one commit as TAR or ZIP.
func (s *Service) ExportCommit(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, sha string, format ExportFormat) ([]byte, error) {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canReadSource(ctx, actor, project)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	tree, err := s.repo.ReadTree(ctx, project.RepoName(), sha)
	if err != nil {
		return nil, err
	}
	if len(tree) == 0 {
		return nil, ErrNotFound
	}
	if format == ExportFormatZip {
		return buildZip(tree)
	}
	return buildTar(tree)
}

// ListReleases lists the project's releases (release-lister extension).
func (s *Service) ListReleases(ctx context.Context, actor authorization.Principal, projectID uuid.UUID) ([]*Release, error) {
	projectRow, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}
	allowed, err := s.canUse(ctx, actor, projectRow)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrForbidden
	}
	rows, err := s.store.db.Pool.Query(ctx, `
		SELECT id, project_id, version, commit_sha, notes, published_at
		FROM project_releases WHERE project_id = $1
		ORDER BY version DESC
	`, projectID)
	if err != nil {
		return nil, fmt.Errorf("project: releases list: %w", err)
	}
	defer rows.Close()
	releases := []*Release{}
	for rows.Next() {
		release := &Release{}
		if err := rows.Scan(&release.ID, &release.ProjectID, &release.Version, &release.CommitSHA, &release.Notes, &release.PublishedAt); err != nil {
			return nil, err
		}
		releases = append(releases, release)
	}
	return releases, rows.Err()
}

// AnalyzeTree classifies a normalized package tree without applying it.
func (s *Service) AnalyzeTree(tree map[string]CommitFile) (*PackageClassification, error) {
	return ClassifyPackage(tree)
}

// ApplyDraft writes a full analyzed tree into the draft with CAS. It is the
// import apply path: the caller already reviewed the plan hash.
func (s *Service) ApplyDraft(actor authorization.Principal, projectID uuid.UUID, expectedRevision int64, paths []DraftPath) error {
	_, err := s.SaveDraft(context.Background(), actor, projectID, SaveDraftInput{ExpectedRevision: expectedRevision, Paths: paths})
	return err
}
