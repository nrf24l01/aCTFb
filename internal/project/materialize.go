package project

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/pkgcompose"
)

// PublishReleaseInput extends the publish request with the compiled
// environment needed for native materialization.
type PublishReleaseInput struct {
	CommitSHA string
	Notes     string
	// Tree is the authorized commit tree (read via ExportCommit internals).
	Tree map[string]CommitFile
	// Classification is the package classification of the tree.
	Classification *PackageClassification
	// TargetKinds lists the materialization kinds (defaults to the compiled
	// node kinds).
	TargetKinds []deployment.Kind
}

// MaterializedRelease is the publish result with materialization references.
type MaterializedRelease struct {
	Release *Release `json:"release"`
	// Materializations: kind → native template version reference.
	Materializations []ReleaseMaterialization `json:"materializations"`
}

// ReleaseMaterialization is one native template version pinned by a release.
type ReleaseMaterialization struct {
	Kind            deployment.Kind `json:"kind"`
	TemplateID      uuid.UUID       `json:"templateId"`
	TemplateVersion int             `json:"templateVersion"`
	VersionID       uuid.UUID       `json:"versionId"`
	ManifestDigest  string          `json:"manifestDigest"`
}

// NativeTemplatePublisher is the narrow deployment-catalog seam the project
// service uses to materialize releases. It is a port: the project package
// must not depend on the deployment service internals, so boot wiring adapts
// the catalog onto this two-method surface.
type NativeTemplatePublisher interface {
	// CreateTemplateNative creates a native template draft with the given
	// manifest JSON and returns its id.
	CreateTemplateNative(ctx context.Context, actor authorization.Principal, slug, name, description string, manifest []byte) (uuid.UUID, error)
	// PublishNative validates and publishes the draft, returning the
	// immutable version.
	PublishNative(ctx context.Context, actor authorization.Principal, templateID uuid.UUID) (*deployment.TemplateVersion, error)
}

// CompileRelease compiles the environment of one release's tree. A static
// task (no environment descriptor) compiles to a nil template and is still a
// valid release.
func (s *Service) CompileRelease(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, commitSHA string) (*pkgcompose.CompiledEnvironment, error) {
	tree, err := s.authorizedTree(ctx, actor, projectID, commitSHA)
	if err != nil {
		return nil, err
	}
	classification, err := ClassifyPackage(tree)
	if err != nil {
		return nil, err
	}
	if classification.Root.Kind == "" {
		return nil, fmt.Errorf("%w: the commit has no package root to compile", ErrValidation)
	}
	pkgTree := make(map[string]pkgcompose.TreeFile, len(tree))
	for path, file := range tree {
		pkgTree[path] = pkgcompose.TreeFile{Path: file.Path, Mode: file.Mode, Content: file.Content}
	}
	return pkgcompose.CompileEnvironment(pkgTree, packageRootView{classification})
}

// packageRootView adapts the classification onto the compiler's root view.
type packageRootView struct {
	classification *PackageClassification
}

func (v packageRootView) RootKind() string          { return v.classification.Root.Kind }
func (v packageRootView) RootFile() string          { return v.classification.Root.File }
func (v packageRootView) RootSlug() string          { return v.classification.Root.Slug }
func (v packageRootView) RootName() string          { return v.classification.Root.Name }
func (v packageRootView) DependencyPaths() []string { return v.classification.Dependencies }

// authorizedTree reads one commit's tree after a source-read check.
func (s *Service) authorizedTree(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, commitSHA string) (map[string]CommitFile, error) {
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
	if _, err := s.store.commitBySha(ctx, s.store.db.Pool, projectID, commitSHA); err != nil {
		return nil, err
	}
	tree, err := s.repo.ReadTree(ctx, project.RepoName(), commitSHA)
	if err != nil {
		return nil, err
	}
	if len(tree) == 0 {
		return nil, ErrNotFound
	}
	return tree, nil
}

// MaterializeRelease compiles the release and pins one native template
// version per target kind. Every materialization is recorded so board
// bindings can resolve the exact immutable version.
func (s *Service) MaterializeRelease(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, input PublishReleaseInput) (*MaterializedRelease, error) {
	if s.publisher == nil {
		return nil, fmt.Errorf("%w: no native template publisher configured", ErrValidation)
	}
	compiled, err := s.CompileRelease(ctx, actor, projectID, input.CommitSHA)
	if err != nil {
		return nil, err
	}
	if compiled.Template == nil || len(compiled.Template.Nodes) == 0 {
		return nil, fmt.Errorf("%w: the release has no compileable environment", ErrValidation)
	}
	if len(compiled.Unresolved) > 0 {
		return nil, fmt.Errorf("%w: unresolved references block publication: %v", ErrValidation, compiled.Unresolved)
	}
	// One native template per project+kind: a stable slug so rebinding works
	// across releases.
	projectRow, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return nil, err
	}

	kinds := input.TargetKinds
	if len(kinds) == 0 {
		seen := map[deployment.Kind]bool{}
		for _, node := range compiled.Template.Nodes {
			if !seen[node.Kind] {
				seen[node.Kind] = true
				kinds = append(kinds, node.Kind)
			}
		}
	}

	result := &MaterializedRelease{}
	for _, kind := range kinds {
		manifest := manifestForKind(compiled.Template, kind)
		if manifest == nil {
			continue
		}
		manifestRaw, err := json.Marshal(manifest)
		if err != nil {
			return nil, err
		}
		// The materialization slug lives in a reserved namespace embedding the
		// project id: project slugs are only per-owner unique, so two projects
		// with the same slug must never collide on a stranger's template
		// (review Important B).
		shortID := strings.ReplaceAll(projectID.String(), "-", "")[:8]
		slug := "mat-" + shortID + "-" + strings.ToLower(string(kind))
		templateID, err := s.publisher.CreateTemplateNative(ctx, actor,
			slug, projectRow.Name+" ("+string(kind)+")",
			"Materialization of "+projectRow.Slug+" release "+shortSHA(input.CommitSHA), manifestRaw)
		if err != nil {
			return nil, fmt.Errorf("materialize %s: %w", kind, err)
		}
		version, err := s.publisher.PublishNative(ctx, actor, templateID)
		if err != nil {
			return nil, fmt.Errorf("publish %s materialization: %w", kind, err)
		}
		digest := manifestDigest(manifestRaw)
		if err := s.store.insertMaterialization(ctx, projectID, input.CommitSHA, kind, version.UUID, digest); err != nil {
			return nil, err
		}
		result.Materializations = append(result.Materializations, ReleaseMaterialization{
			Kind:            kind,
			TemplateID:      templateID,
			TemplateVersion: version.Version,
			VersionID:       version.UUID,
			ManifestDigest:  digest,
		})
	}
	return result, nil
}

// manifestForKind returns a single-kind copy of the compiled template: the
// native catalog requires one kind per template.
func manifestForKind(template *deployment.Template, kind deployment.Kind) *deployment.Template {
	nodes := []deployment.Node{}
	for _, node := range template.Nodes {
		if node.Kind == kind {
			nodes = append(nodes, node)
		}
	}
	if len(nodes) == 0 {
		return nil
	}
	copy := *template
	copy.Nodes = nodes
	return &copy
}

// manifestDigest hashes the manifest bytes.
func manifestDigest(raw []byte) string {
	sum := sha256.Sum256(raw)
	return "sha256:" + hex.EncodeToString(sum[:])
}

// insertMaterialization records one (release, kind) → native version pin.
func (st *pgStore) insertMaterialization(ctx context.Context, projectID uuid.UUID, commitSHA string, kind deployment.Kind, versionID uuid.UUID, digest string) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNoDatabase
	}
	var releaseID uuid.UUID
	if err := st.db.Pool.QueryRow(ctx, `
		SELECT id FROM project_releases WHERE project_id = $1 AND commit_sha = $2
	`, projectID, commitSHA).Scan(&releaseID); err != nil {
		return fmt.Errorf("%w: release for commit %s not found", ErrNotFound, commitSHA[:8])
	}
	if _, err := st.db.Pool.Exec(ctx, `
		INSERT INTO project_release_materializations (release_id, kind, deployment_template_version_id, manifest_digest)
		VALUES ($1,$2,$3,$4)
		ON CONFLICT (release_id, kind) DO UPDATE
		SET deployment_template_version_id = EXCLUDED.deployment_template_version_id,
		    manifest_digest = EXCLUDED.manifest_digest
	`, releaseID, string(kind), versionID, digest); err != nil {
		return fmt.Errorf("project: materialization: %w", err)
	}
	return nil
}

// ModuleAuthorizer is the narrow gate for board-side actions: the caller
// must hold module.tasks.manage on the target board/module. Boot wiring
// adapts the instances/boards authorization onto it.
type ModuleAuthorizer interface {
	CanManageModule(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) (bool, error)
}

// WithModuleAuthorizer wires the board-side gate.
func WithModuleAuthorizer(a ModuleAuthorizer) Option {
	return func(s *Service) {
		if a != nil {
			s.moduleAuthorizer = a
		}
	}
}

// BindRelease attaches a board module to one exact release with overrides.
// BOTH gates must pass: publish-grade access on the source project AND
// module.tasks.manage on the target board/module (review finding: the
// project-side gate alone let any project publisher bind any board).
func (s *Service) BindRelease(ctx context.Context, actor authorization.Principal, projectID uuid.UUID, commitSHA string, boardID, moduleID uuid.UUID, overrides map[string]any) error {
	project, err := s.store.projectByID(ctx, s.store.db.Pool, projectID, false)
	if err != nil {
		return err
	}
	// Gate 1: publish-grade action on the source project.
	allowed, err := s.canPublish(ctx, actor, project)
	if err != nil {
		return err
	}
	if !allowed {
		return ErrForbidden
	}
	// Gate 2: manage authorization on the target board/module.
	if s.moduleAuthorizer == nil {
		return fmt.Errorf("%w: no module authorizer configured for board binding", ErrValidation)
	}
	canManage, err := s.moduleAuthorizer.CanManageModule(ctx, actor, boardID, moduleID)
	if err != nil {
		return err
	}
	if !canManage {
		return ErrForbidden
	}
	var releaseID uuid.UUID
	if err := s.store.db.Pool.QueryRow(ctx, `
		SELECT id FROM project_releases WHERE project_id = $1 AND commit_sha = $2
	`, projectID, commitSHA).Scan(&releaseID); err != nil {
		return fmt.Errorf("%w: release for commit %s not found", ErrNotFound, commitSHA[:8])
	}
	payload, _ := json.Marshal(overrides)
	if _, err := s.store.db.Pool.Exec(ctx, `
		INSERT INTO project_release_bindings (release_id, board_id, module_id, bound_by, overrides)
		VALUES ($1,$2,$3,$4,$5::jsonb)
		ON CONFLICT (release_id, module_id) DO UPDATE
		SET overrides = EXCLUDED.overrides, bound_by = EXCLUDED.bound_by
	`, releaseID, boardID, moduleID, actor.UserID, payload); err != nil {
		return fmt.Errorf("project: release binding: %w", err)
	}
	return nil
}

var _ = json.Marshal

// shortSHA prefixes a commit for display, guarding the slice.
func shortSHA(sha string) string {
	if len(sha) > 8 {
		return sha[:8]
	}
	return sha
}
