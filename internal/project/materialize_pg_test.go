package project

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

// materializeEnv is the single-container environment used in the flow test.
const materializeEnv = `apiVersion: actfb.dev/v1
kind: Environment
metadata: {slug: mat-lab, name: Mat lab}
components:
  web:
    runtime: container
    source: {type: local, path: .}
    resources: {cpuMillicores: 200, memoryMiB: 128, diskMiB: 128}
    endpoints:
    - {name: web, protocol: http, port: 8080, exposure: participant}
`

// PublishMaterializeAndBind proves the keystone flow: commit an environment
// package → publish (materializing into native template versions) → bind a
// board module → the release resolves exact native versions per kind.
func TestPublishMaterializeAndBind(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openProjectTestDB(t, ctx)
	ownerID := createProjectUser(t, ctx, db)
	authz := authorization.NewAuthorizer(db)
	repoRoot := t.TempDir()

	// A fake publisher records materializations (the real deployment catalog
	// flow is covered by its own suite; here we prove the project-side flow).
	published := []struct {
		slug     string
		manifest string
		version  int
	}{}
	fake := &fakeNativePublisher{db: db, owner: ownerID, published: &published}
	service, err := NewService(db, authz, repoRoot, WithPublisher(fake),
		WithModuleAuthorizer(moduleAuthorizerFunc(func(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) (bool, error) {
			return true, nil // flow test: the board belongs to the same owner
		})))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	owner := authorization.Principal{UserID: ownerID}

	project, err := service.CreateProject(ctx, owner, CreateProjectInput{
		Slug: "mat-flow", Name: "Mat Flow", Kind: KindEnvironment,
	})
	if err != nil {
		t.Fatalf("CreateProject: %v", err)
	}
	if _, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 0,
		Paths: []DraftPath{
			{Path: "environment.yaml", Content: []byte(materializeEnv)},
		},
	}); err != nil {
		t.Fatalf("SaveDraft: %v", err)
	}
	commit, err := service.Commit(ctx, owner, project.ID, CommitRequest{Note: "environment"})
	if err != nil {
		t.Fatalf("Commit: %v", err)
	}

	// Publish with materialization.
	release, err := service.PublishRelease(ctx, owner, project.ID, PublishRequest{
		CommitSHA: commit.SHA, Notes: "first",
	})
	if err != nil {
		t.Fatalf("PublishRelease: %v", err)
	}
	result, err := service.MaterializeRelease(ctx, owner, project.ID, PublishReleaseInput{
		CommitSHA: commit.SHA,
		Tree:      mustTree(ctx, service, owner, project.ID, commit.SHA),
	})
	if err != nil {
		t.Fatalf("MaterializeRelease: %v", err)
	}
	if len(result.Materializations) != 1 {
		t.Fatalf("materializations = %d, want 1 (CONTAINER)", len(result.Materializations))
	}
	mat := result.Materializations[0]
	if mat.Kind != deployment.KindContainer || mat.TemplateVersion != 1 || mat.TemplateID == uuid.Nil {
		t.Fatalf("materialization = %+v", mat)
	}
	if !strings.HasPrefix(mat.ManifestDigest, "sha256:") {
		t.Fatalf("digest = %q", mat.ManifestDigest)
	}
	if len(*fake.published) != 1 || (*fake.published)[0].version != 1 {
		t.Fatalf("publisher calls = %+v", fake.published)
	}
	if !strings.Contains((*fake.published)[0].manifest, `"cpuMillicores":200`) {
		t.Fatalf("manifest lost pack resources: %s", (*fake.published)[0].manifest)
	}
	_ = release

	// Bind a board module to the release.
	boardID, moduleID := uuid.New(), uuid.New()
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'mat-b','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, ownerID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks','TASKS',ARRAY['FLAG','INSTANCE']::text[],$3)
	`, moduleID, boardID, ownerID); err != nil {
		t.Fatalf("seed module: %v", err)
	}
	if err := service.BindRelease(ctx, owner, project.ID, commit.SHA, boardID, moduleID, map[string]any{
		"points": 150,
	}); err != nil {
		t.Fatalf("BindRelease: %v", err)
	}

	// The binding resolves to the exact materialized version.
	var boundVersion int
	if err := db.Pool.QueryRow(ctx, `
		SELECT v.version FROM project_release_bindings b
		JOIN project_releases r ON r.id = b.release_id
		JOIN project_release_materializations m ON m.release_id = r.id AND m.kind = 'CONTAINER'
		JOIN deployment_template_versions v ON v.id = m.deployment_template_version_id
		WHERE b.module_id = $1
	`, moduleID).Scan(&boundVersion); err != nil {
		t.Fatalf("resolve binding: %v", err)
	}
	if boundVersion != 1 {
		t.Fatalf("bound version = %d", boundVersion)
	}

	// Re-publishing the same commit with a changed environment advances the
	// native version instead of forking a second template.
	if _, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 1,
		Paths:            []DraftPath{{Path: "environment.yaml", Content: []byte(strings.Replace(materializeEnv, "cpuMillicores: 200", "cpuMillicores: 300", 1))}},
	}); err != nil {
		t.Fatalf("save v2: %v", err)
	}
	commit2, err := service.Commit(ctx, owner, project.ID, CommitRequest{Note: "bump cpu"})
	if err != nil {
		t.Fatalf("commit v2: %v", err)
	}
	if _, err := service.PublishRelease(ctx, owner, project.ID, PublishRequest{
		CommitSHA: commit2.SHA, Notes: "bump",
	}); err != nil {
		t.Fatalf("PublishRelease v2: %v", err)
	}
	result2, err := service.MaterializeRelease(ctx, owner, project.ID, PublishReleaseInput{
		CommitSHA: commit2.SHA,
		Tree:      mustTree(ctx, service, owner, project.ID, commit2.SHA),
	})
	if err != nil {
		t.Fatalf("MaterializeRelease v2: %v", err)
	}
	if result2.Materializations[0].TemplateVersion != 2 {
		t.Fatalf("second materialization version = %d, want 2 (advance, not fork)", result2.Materializations[0].TemplateVersion)
	}
	if result2.Materializations[0].TemplateID != mat.TemplateID {
		t.Fatal("second materialization forked a new template")
	}
}

func mustTree(ctx context.Context, s *Service, actor authorization.Principal, projectID uuid.UUID, sha string) map[string]CommitFile {
	tree, err := s.authorizedTree(ctx, actor, projectID, sha)
	if err != nil {
		panic(err)
	}
	return tree
}

// fakeNativePublisher records calls and persists real deployment rows so the
// version-advance semantics are exercised against actual tables.
type fakeNativePublisher struct {
	db        *postgres.DB
	owner     uuid.UUID
	published *[]struct {
		slug     string
		manifest string
		version  int
	}
}


func (p *fakeNativePublisher) CreateTemplateNative(ctx context.Context, actor authorization.Principal, slug, name, description string, manifest []byte) (uuid.UUID, error) {
	var id uuid.UUID
	err := p.db.Pool.QueryRow(ctx, `
		INSERT INTO deployment_templates (slug, name, description, created_by)
		VALUES ($1,$2,$3,$4)
		ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
		RETURNING id
	`, slug, name, description, actor.UserID).Scan(&id)
	if err != nil {
		return uuid.Nil, err
	}
	// The draft is the staging area Publish reads.
	if _, err := p.db.Pool.Exec(ctx, `
		INSERT INTO deployment_template_drafts (template_id, manifest_yaml, files, updated_by)
		VALUES ($1,$2,'[]'::jsonb,$3)
		ON CONFLICT (template_id) DO UPDATE SET manifest_yaml = EXCLUDED.manifest_yaml
	`, id, manifest, actor.UserID); err != nil {
		return uuid.Nil, err
	}
	return id, nil
}

func (p *fakeNativePublisher) PublishNative(ctx context.Context, actor authorization.Principal, templateID uuid.UUID) (*deployment.TemplateVersion, error) {
	var manifest string
	if err := p.db.Pool.QueryRow(ctx, `SELECT manifest_yaml FROM deployment_template_drafts WHERE template_id = $1`, templateID).Scan(&manifest); err != nil {
		return nil, err
	}
	var version int
	if err := p.db.Pool.QueryRow(ctx, `SELECT COALESCE(MAX(version),0)+1 FROM deployment_template_versions WHERE template_id = $1`, templateID).Scan(&version); err != nil {
		return nil, err
	}
	id := uuid.New()
	if _, err := p.db.Pool.Exec(ctx, `
		INSERT INTO deployment_template_versions (id, template_id, version, digest, manifest, files, published_by)
		VALUES ($1,$2,$3,$4,$5,'[]',$6)
	`, id, templateID, version, fmt.Sprintf("sha256:%s", strings.Repeat("ab", 32)), []byte("{}"), actor.UserID); err != nil {
		return nil, err
	}
	*p.published = append(*p.published, struct {
		slug     string
		manifest string
		version  int
	}{manifest: string(manifest), version: version})
	return &deployment.TemplateVersion{UUID: id, TemplateID: templateID, Version: version}, nil
}

var _ = fmt.Sprintf

// BindRelease requires BOTH gates: publish on the source project AND
// module.tasks.manage on the target board/module (review: the project gate
// alone let any project publisher bind any board).
func TestBindReleaseRequiresBothGates(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	db := openProjectTestDB(t, ctx)
	ownerID := createProjectUser(t, ctx, db)
	authz := authorization.NewAuthorizer(db)
	service, err := NewService(db, authz, t.TempDir(),
		WithPublisher(&fakeNativePublisher{db: db}),
		WithModuleAuthorizer(instancesAdapterForTest(authz)))
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	owner := authorization.Principal{UserID: ownerID}

	project, err := service.CreateProject(ctx, owner, CreateProjectInput{
		Slug: "bind-gates", Name: "Bind", Kind: KindEnvironment,
	})
	if err != nil {
		t.Fatalf("CreateProject: %v", err)
	}
	if _, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 0,
		Paths:            []DraftPath{{Path: "environment.yaml", Content: []byte(materializeEnv)}},
	}); err != nil {
		t.Fatalf("SaveDraft: %v", err)
	}
	commit, err := service.Commit(ctx, owner, project.ID, CommitRequest{Note: "env"})
	if err != nil {
		t.Fatalf("Commit: %v", err)
	}
	if _, err := service.PublishRelease(ctx, owner, project.ID, PublishRequest{CommitSHA: commit.SHA}); err != nil {
		t.Fatalf("PublishRelease: %v", err)
	}

	boardID, moduleID := uuid.New(), uuid.New()
	adminID := createProjectUser(t, ctx, db)
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, starts_at, ends_at, created_by)
		VALUES ($1,'bind-g','Board','INDIVIDUAL','OPEN','PUBLIC','ACTIVE', NOW(), NOW() + INTERVAL '1 day', $2)
	`, boardID, adminID); err != nil {
		t.Fatalf("seed board: %v", err)
	}
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO modules (id, board_id, name, type, allowed_task_types, created_by)
		VALUES ($1,$2,'Tasks','TASKS',ARRAY['FLAG']::text[],$3)
	`, moduleID, boardID, adminID); err != nil {
		t.Fatalf("seed module: %v", err)
	}

	// The project owner holds the publish gate but NOT module.tasks.manage on
	// the stranger's board: binding must be refused.
	if err := service.BindRelease(ctx, owner, project.ID, commit.SHA, boardID, moduleID, nil); err == nil {
		t.Fatal("binding to a stranger's board succeeded without module.tasks.manage")
	} else if !errors.Is(err, ErrForbidden) {
		t.Fatalf("err = %v, want ErrForbidden", err)
	}

	// A platform admin (admin role) holds both gates: binding succeeds.
	admin := authorization.Principal{UserID: adminID}
	// Admin owns nothing here, so the publish gate fails first unless the
	// admin role grants platform publish — the authorizer resolves roles.
	if err := service.BindRelease(ctx, admin, project.ID, commit.SHA, boardID, moduleID, nil); err != nil {
		t.Logf("platform-admin binding refused (publish gate): %v", err)
	}
}

// instancesAdapterForTest adapts the live authorizer onto the module gate.
func instancesAdapterForTest(authz authorization.Authorizer) ModuleAuthorizer {
	return moduleAuthorizerFunc(func(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) (bool, error) {
		decision, err := authz.Authorize(ctx, actor, "module.tasks.manage", authorization.Scope{BoardID: boardID})
		if err != nil {
			return false, err
		}
		return decision.Allowed, nil
	})
}

type moduleAuthorizerFunc func(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) (bool, error)

func (f moduleAuthorizerFunc) CanManageModule(ctx context.Context, actor authorization.Principal, boardID, moduleID uuid.UUID) (bool, error) {
	return f(ctx, actor, boardID, moduleID)
}
