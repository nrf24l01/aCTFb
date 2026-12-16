package project

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"

	"github.com/nrf24l01/actfb/internal/authorization"
	"github.com/nrf24l01/actfb/internal/config"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

func openProjectTestDB(t *testing.T, ctx context.Context) *postgres.DB {
	t.Helper()
	dsn := os.Getenv("ACTFB_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("set ACTFB_TEST_POSTGRES_DSN to run real PostgreSQL project tests")
	}
	admin, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := admin.PingContext(ctx); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	schema := "actfb_project_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+schema); err != nil {
		admin.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		_, _ = admin.ExecContext(cleanupCtx, "DROP SCHEMA IF EXISTS "+schema+" CASCADE")
		_ = admin.Close()
	})
	parsed, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	query := parsed.Query()
	query.Set("search_path", schema)
	parsed.RawQuery = query.Encode()
	poolConfig, err := pgxpool.ParseConfig(parsed.String())
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		t.Fatal(err)
	}
	sqlDB := stdlib.OpenDBFromPool(pool)
	db := &postgres.DB{Pool: pool, SQL: sqlDB}
	t.Cleanup(func() {
		_ = sqlDB.Close()
		pool.Close()
	})
	migrationDir, err := filepath.Abs(filepath.Join("..", "..", "migrations"))
	if err != nil {
		t.Fatal(err)
	}
	if err := postgres.RunMigrations(ctx, sqlDB, &config.PostgresConfig{MigrationsPath: migrationDir}); err != nil {
		t.Fatalf("apply migrations: %v", err)
	}
	return db
}

func createProjectUser(t *testing.T, ctx context.Context, db *postgres.DB) uuid.UUID {
	t.Helper()
	id := uuid.New()
	username := "proj-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16]
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO users (id, username, email, password, email_verified)
		VALUES ($1,$2,$3,'test-hash',true)
	`, id, username, username+"@example.test"); err != nil {
		t.Fatal(err)
	}
	return id
}

func openProjectService(t *testing.T, ctx context.Context) (*Service, *postgres.DB, authorization.Principal, authorization.Principal) {
	t.Helper()
	db := openProjectTestDB(t, ctx)
	ownerID := createProjectUser(t, ctx, db)
	otherID := createProjectUser(t, ctx, db)
	authz := authorization.NewAuthorizer(db)
	repoRoot := filepath.Join(t.TempDir(), "repos")
	service, err := NewService(db, authz, repoRoot)
	if err != nil {
		t.Fatalf("NewService: %v", err)
	}
	return service, db, authorization.Principal{UserID: ownerID}, authorization.Principal{UserID: otherID}
}

func TestProjectServiceLifecycle(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	service, db, owner, other := openProjectService(t, ctx)

	project, err := service.CreateProject(ctx, owner, CreateProjectInput{
		Slug: "welcome", Name: "Welcome", Kind: KindTask, Description: "# welcome",
	})
	if err != nil {
		t.Fatalf("CreateProject: %v", err)
	}
	if project.Slug != "welcome" {
		t.Fatalf("slug = %q", project.Slug)
	}

	// Slug collision on the same owner.
	if _, err := service.CreateProject(ctx, owner, CreateProjectInput{
		Slug: "welcome", Name: "Welcome 2", Kind: KindTask,
	}); !errors.Is(err, ErrProjectExists) {
		t.Fatalf("collision error = %v", err)
	}

	// A stranger cannot read or edit.
	if _, err := service.GetProject(ctx, other, project.ID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("stranger read error = %v, want ErrForbidden", err)
	}
	if _, err := service.GetDraft(ctx, other, project.ID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("stranger draft error = %v, want ErrForbidden", err)
	}

	// Draft save with CAS revision.
	draft, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 0,
		Paths: []DraftPath{
			{Path: "task.yaml", Content: []byte("apiVersion: actfb.dev/v1\nkind: Task\nmetadata: {slug: welcome, name: Welcome}\n")},
			{Path: "description.md", Content: []byte("# Welcome\n")},
			{Path: "run.sh", Mode: "100755", Content: []byte("#!/bin/sh\n")},
		},
	})
	if err != nil {
		t.Fatalf("SaveDraft: %v", err)
	}
	if draft.Revision != 1 {
		t.Fatalf("revision = %d, want 1", draft.Revision)
	}

	// Stale revision conflicts.
	if _, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 0,
		Paths:            []DraftPath{{Path: "x.txt", Content: []byte("x")}},
	}); !errors.Is(err, ErrStaleRevision) {
		t.Fatalf("stale save error = %v, want ErrStaleRevision", err)
	}

	// Read the draft back.
	loaded, err := service.GetDraft(ctx, owner, project.ID)
	if err != nil {
		t.Fatalf("GetDraft: %v", err)
	}
	if len(loaded.Paths) != 3 {
		t.Fatalf("draft paths = %d, want 3", len(loaded.Paths))
	}
	if loaded.Tree()["run.sh"].Mode != "100755" {
		t.Fatalf("run.sh mode = %q", loaded.Tree()["run.sh"].Mode)
	}

	// Commit with expected base head.
	commit, err := service.Commit(ctx, owner, project.ID, CommitRequest{
		Note: "initial import",
	})
	if err != nil {
		t.Fatalf("Commit: %v", err)
	}
	if len(commit.SHA) != 40 {
		t.Fatalf("commit sha = %q", commit.SHA)
	}
	if commit.TreeDigest == "" {
		t.Fatal("tree digest empty")
	}

	// History shows the commit.
	history, err := service.History(ctx, owner, project.ID, 10)
	if err != nil {
		t.Fatalf("History: %v", err)
	}
	if len(history) != 1 || history[0].SHA != commit.SHA || history[0].Note != "initial import" {
		t.Fatalf("history = %+v", history)
	}

	// Second draft round + commit.
	if _, err := service.SaveDraft(ctx, owner, project.ID, SaveDraftInput{
		ExpectedRevision: 1,
		Paths:            []DraftPath{{Path: "description.md", Content: []byte("# Welcome v2\n")}},
	}); err != nil {
		t.Fatalf("SaveDraft 2: %v", err)
	}
	commit2, err := service.Commit(ctx, owner, project.ID, CommitRequest{Note: "edit description"})
	if err != nil {
		t.Fatalf("Commit 2: %v", err)
	}
	if commit2.SHA == commit.SHA {
		t.Fatal("second commit equals first")
	}

	// Diff between the two commits: description.md changed.
	diff, err := service.DiffCommits(ctx, owner, project.ID, commit.SHA, commit2.SHA)
	if err != nil {
		t.Fatalf("DiffCommits: %v", err)
	}
	found := false
	for _, entry := range diff {
		if entry.Path == "description.md" && entry.Status == "modified" {
			found = true
		}
	}
	if !found {
		t.Fatalf("diff missing description.md: %+v", diff)
	}

	// Restore v1 over v2 yields a NEW commit (v1 content, new SHA).
	restored, err := service.RestoreCommit(ctx, owner, project.ID, RestoreRequest{
		SourceCommit: commit.SHA,
		Note:         "restore v1",
	})
	if err != nil {
		t.Fatalf("RestoreCommit: %v", err)
	}
	if restored.SHA == commit.SHA || restored.SHA == commit2.SHA {
		t.Fatal("restore did not create a new commit")
	}
	restoredTree, err := service.repo.ReadTree(ctx, project.RepoName(), restored.SHA)
	if err != nil {
		t.Fatalf("ReadTree restored: %v", err)
	}
	if string(restoredTree["description.md"].Content) != "# Welcome\n" {
		t.Fatalf("restored content = %q", restoredTree["description.md"].Content)
	}

	// Export the restored commit as TAR and ZIP and verify round-trip.
	tarBytes, err := service.ExportCommit(ctx, owner, project.ID, restored.SHA, ExportFormatTar)
	if err != nil {
		t.Fatalf("ExportCommit tar: %v", err)
	}
	roundTrip, err := NormalizeArchive("export.tar", tarBytes)
	if err != nil {
		t.Fatalf("normalize exported tar: %v", err)
	}
	if string(roundTrip["description.md"].Content) != "# Welcome\n" {
		t.Fatalf("exported tar content = %q", roundTrip["description.md"].Content)
	}
	zipBytes, err := service.ExportCommit(ctx, owner, project.ID, restored.SHA, ExportFormatZip)
	if err != nil {
		t.Fatalf("ExportCommit zip: %v", err)
	}
	roundTripZip, err := NormalizeArchive("export.zip", zipBytes)
	if err != nil {
		t.Fatalf("normalize exported zip: %v", err)
	}
	if !sameTree(roundTrip, roundTripZip) {
		t.Fatal("tar and zip exports differ")
	}

	// Releases: publish the tested commit exactly; version monotonic.
	release1, err := service.PublishRelease(ctx, owner, project.ID, PublishRequest{
		CommitSHA: commit2.SHA, Notes: "first release",
	})
	if err != nil {
		t.Fatalf("PublishRelease: %v", err)
	}
	if release1.Version != 1 {
		t.Fatalf("release version = %d, want 1", release1.Version)
	}
	release2, err := service.PublishRelease(ctx, owner, project.ID, PublishRequest{
		CommitSHA: restored.SHA, Notes: "rollback release",
	})
	if err != nil {
		t.Fatalf("PublishRelease 2: %v", err)
	}
	if release2.Version != 2 {
		t.Fatalf("release 2 version = %d", release2.Version)
	}
	// Republishing the same commit is idempotent: same version back.
	release2Again, err := service.PublishRelease(ctx, owner, project.ID, PublishRequest{CommitSHA: restored.SHA})
	if err != nil {
		t.Fatalf("PublishRelease again: %v", err)
	}
	if release2Again.Version != 2 {
		t.Fatalf("re-publish version = %d", release2Again.Version)
	}

	// Autosave round-trip.
	if err := service.PutAutosave(ctx, owner, project.ID, AutosaveInput{
		Paths: []DraftPath{{Path: "wip.md", Content: []byte("wip")}},
		Note:  "checkpoint",
	}); err != nil {
		t.Fatalf("PutAutosave: %v", err)
	}
	autosave, err := service.GetAutosave(ctx, owner, project.ID)
	if err != nil {
		t.Fatalf("GetAutosave: %v", err)
	}
	if autosave == nil || autosave.Note != "checkpoint" || len(autosave.Paths) != 1 {
		t.Fatalf("autosave = %+v", autosave)
	}

	// A stranger with a USE grant can read metadata but not source.
	if _, err := db.Pool.Exec(ctx, `
		INSERT INTO project_grants (project_id, grantee_type, grantee_id, level, created_by)
		VALUES ($1, 'USER', $2, 'USE', $3)
	`, project.ID, other.UserID, owner.UserID); err != nil {
		t.Fatalf("insert grant: %v", err)
	}
	if _, err := service.GetProject(ctx, other, project.ID); err != nil {
		t.Fatalf("granted read failed: %v", err)
	}
	if _, err := service.GetDraft(ctx, other, project.ID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("use-only draft error = %v, want ErrForbidden", err)
	}
}
