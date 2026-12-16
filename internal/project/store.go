package project

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/nrf24l01/actfb/internal/platform/postgres"
)

type querier interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// ErrNoDatabase is returned when the store is used without a database.
var ErrNoDatabase = errors.New("project: no database configured")

// pgStore persists project metadata. Git holds the canonical tree; PostgreSQL
// holds identity, drafts, commits and releases.
type pgStore struct {
	db *postgres.DB
}

func newStore(db *postgres.DB) *pgStore { return &pgStore{db: db} }

// isUniqueViolation reports a PostgreSQL unique constraint failure.
func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code == "23505"
	}
	return false
}

func scanProject(row pgx.Row) (*Project, error) {
	p := &Project{}
	err := row.Scan(&p.ID, &p.OwnerID, &p.Slug, &p.Name, &p.Kind, &p.AccessScope,
		&p.Description, &p.RepoPath, &p.CreatedAt, &p.UpdatedAt, &p.ArchivedAt)
	if err != nil {
		return nil, err
	}
	return p, nil
}

const projectColumns = `id, owner_id, slug, name, kind, access_scope, description, repo_path, created_at, updated_at, archived_at`

func (s *pgStore) insertProject(ctx context.Context, q querier, owner uuid.UUID, input CreateProjectInput, repoPath string) (*Project, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	p := &Project{}
	err := q.QueryRow(ctx, `
		INSERT INTO projects (owner_id, slug, name, kind, access_scope, description, repo_path)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
		RETURNING `+projectColumns,
		owner, input.Slug, input.Name, input.Kind, input.AccessScope, input.Description, repoPath,
	).Scan(&p.ID, &p.OwnerID, &p.Slug, &p.Name, &p.Kind, &p.AccessScope,
		&p.Description, &p.RepoPath, &p.CreatedAt, &p.UpdatedAt, &p.ArchivedAt)
	if err != nil {
		if isUniqueViolation(err) {
			return nil, ErrProjectExists
		}
		return nil, fmt.Errorf("project: insert: %w", err)
	}
	return p, nil
}

func (s *pgStore) projectByID(ctx context.Context, q querier, id uuid.UUID, forUpdate bool) (*Project, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	query := `SELECT ` + projectColumns + ` FROM projects WHERE id = $1`
	if forUpdate {
		query += ` FOR UPDATE`
	}
	p, err := scanProject(q.QueryRow(ctx, query, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("project: by id: %w", err)
	}
	return p, nil
}

func (s *pgStore) listProjects(ctx context.Context, q querier, owner uuid.UUID, limit, offset int) ([]*Project, int64, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, 0, ErrNoDatabase
	}
	rows, err := q.Query(ctx, `
		SELECT `+projectColumns+` FROM projects
		WHERE owner_id = $1 AND archived_at IS NULL
		ORDER BY updated_at DESC
		LIMIT $2 OFFSET $3
	`, owner, limit, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("project: list: %w", err)
	}
	defer rows.Close()
	projects := []*Project{}
	for rows.Next() {
		p := &Project{}
		if err := rows.Scan(&p.ID, &p.OwnerID, &p.Slug, &p.Name, &p.Kind, &p.AccessScope,
			&p.Description, &p.RepoPath, &p.CreatedAt, &p.UpdatedAt, &p.ArchivedAt); err != nil {
			return nil, 0, err
		}
		projects = append(projects, p)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	var total int64
	if err := q.QueryRow(ctx, `SELECT COUNT(*) FROM projects WHERE owner_id = $1 AND archived_at IS NULL`, owner).Scan(&total); err != nil {
		return nil, 0, err
	}
	return projects, total, nil
}

// grantLevelFor returns the highest active grant level for (project, user).
// An empty result means no grant.
func (s *pgStore) grantLevelFor(ctx context.Context, q querier, projectID, userID uuid.UUID) (GrantLevel, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return "", ErrNoDatabase
	}
	var level GrantLevel
	err := q.QueryRow(ctx, `
		SELECT level FROM project_grants
		WHERE project_id = $1 AND grantee_type = 'USER' AND grantee_id = $2 AND revoked_at IS NULL
		ORDER BY level DESC
		LIMIT 1
	`, projectID, userID).Scan(&level)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("project: grant lookup: %w", err)
	}
	return level, nil
}

// draftPathWire is the JSON wire form of one draft path.
type draftPathWire struct {
	Path       string `json:"path"`
	Mode       string `json:"mode,omitempty"`
	ContentB64 string `json:"contentB64,omitempty"`
	Deleted    bool   `json:"deleted,omitempty"`
}

func encodeDraftPaths(paths []DraftPath) []byte {
	wire := make([]draftPathWire, 0, len(paths))
	for _, p := range paths {
		wire = append(wire, draftPathWire{Path: p.Path, Mode: p.Mode, ContentB64: encodeBase64(p.Content), Deleted: p.Deleted})
	}
	data, _ := json.Marshal(wire)
	return data
}

func decodeDraftPaths(data []byte) []DraftPath {
	var wire []draftPathWire
	if len(data) == 0 {
		return nil
	}
	if err := json.Unmarshal(data, &wire); err != nil {
		return nil
	}
	paths := make([]DraftPath, 0, len(wire))
	for _, w := range wire {
		paths = append(paths, DraftPath{Path: w.Path, Mode: w.Mode, Content: decodeBase64(w.ContentB64), Deleted: w.Deleted})
	}
	return paths
}

// draftRow is the persisted draft shape.
type draftRow struct {
	Revision  int64
	Paths     []DraftPath
	UpdatedBy uuid.UUID
	UpdatedAt time.Time
}

func (s *pgStore) upsertDraft(ctx context.Context, q querier, projectID uuid.UUID, expected int64, paths []DraftPath, actor uuid.UUID) (*draftRow, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	// Monotonic CAS revision: the update only lands when the stored revision
	// still equals the caller's expected value. A missing draft row is only
	// writable at expected revision 0 (initial insert).
	row := &draftRow{}
	var contentRaw []byte
	err := q.QueryRow(ctx, `
		UPDATE project_drafts
		SET revision = revision + 1, content = $2::jsonb, updated_by = $3, updated_at = NOW()
		WHERE project_id = $1 AND revision = $4
		RETURNING revision, content, updated_by, updated_at
	`, projectID, string(encodeDraftPaths(paths)), actor, expected).Scan(
		&row.Revision, &contentRaw, &row.UpdatedBy, &row.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		if expected != 0 {
			return nil, ErrStaleRevision
		}
		err = q.QueryRow(ctx, `
			INSERT INTO project_drafts (project_id, revision, content, updated_by)
			VALUES ($1, 1, $2::jsonb, $3)
			RETURNING revision, content, updated_by, updated_at
		`, projectID, string(encodeDraftPaths(paths)), actor).Scan(
			&row.Revision, &contentRaw, &row.UpdatedBy, &row.UpdatedAt,
		)
		if isUniqueViolation(err) {
			// The row appeared (or a concurrent writer holds a higher
			// revision): from this caller's viewpoint the revision is stale.
			return nil, ErrStaleRevision
		}
	}
	if err != nil {
		return nil, fmt.Errorf("project: draft cas update: %w", err)
	}
	row.Paths = decodeDraftPaths(contentRaw)
	return row, nil
}

func (s *pgStore) draft(ctx context.Context, q querier, projectID uuid.UUID) (*draftRow, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	row := &draftRow{}
	var contentRaw []byte
	err := q.QueryRow(ctx, `
		SELECT revision, content, updated_by, updated_at FROM project_drafts WHERE project_id = $1
	`, projectID).Scan(&row.Revision, &contentRaw, &row.UpdatedBy, &row.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("project: draft read: %w", err)
	}
	row.Paths = decodeDraftPaths(contentRaw)
	return row, nil
}

func (s *pgStore) insertCommit(ctx context.Context, q querier, projectID uuid.UUID, sha, treeDigest, note string, author uuid.UUID) error {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return ErrNoDatabase
	}
	if _, err := q.Exec(ctx, `
		INSERT INTO project_commits (project_id, commit_sha, note, author_id, tree_digest)
		VALUES ($1,$2,$3,$4,$5)
	`, projectID, sha, note, author, treeDigest); err != nil {
		if isUniqueViolation(err) {
			return ErrCommitExists
		}
		return fmt.Errorf("project: insert commit: %w", err)
	}
	return nil
}

func (s *pgStore) commitBySha(ctx context.Context, q querier, projectID uuid.UUID, sha string) (*CommitRecord, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	record := &CommitRecord{}
	var author *uuid.UUID
	err := q.QueryRow(ctx, `
		SELECT commit_sha, note, tree_digest, author_id, created_at
		FROM project_commits WHERE project_id = $1 AND commit_sha = $2
	`, projectID, sha).Scan(&record.SHA, &record.Note, &record.TreeDigest, &author, &record.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("project: commit read: %w", err)
	}
	if author != nil {
		record.AuthorID = *author
	}
	return record, nil
}

func (s *pgStore) listCommits(ctx context.Context, q querier, projectID uuid.UUID, limit int) ([]*CommitRecord, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	rows, err := q.Query(ctx, `
		SELECT commit_sha, note, tree_digest, author_id, created_at
		FROM project_commits WHERE project_id = $1
		ORDER BY created_at DESC
		LIMIT $2
	`, projectID, limit)
	if err != nil {
		return nil, fmt.Errorf("project: commits list: %w", err)
	}
	defer rows.Close()
	records := []*CommitRecord{}
	for rows.Next() {
		record := &CommitRecord{}
		var author *uuid.UUID
		if err := rows.Scan(&record.SHA, &record.Note, &record.TreeDigest, &author, &record.CreatedAt); err != nil {
			return nil, err
		}
		if author != nil {
			record.AuthorID = *author
		}
		records = append(records, record)
	}
	return records, rows.Err()
}

func (s *pgStore) insertRelease(ctx context.Context, q querier, projectID uuid.UUID, version int, sha, notes string, lockDigest json.RawMessage, actor uuid.UUID) (*Release, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	release := &Release{}
	err := q.QueryRow(ctx, `
		INSERT INTO project_releases (project_id, version, commit_sha, notes, lock_digest, published_by)
		VALUES ($1,$2,$3,$4,$5,$6)
		RETURNING id, project_id, version, commit_sha, notes, published_at
	`, projectID, version, sha, notes, lockDigest, actor).Scan(
		&release.ID, &release.ProjectID, &release.Version, &release.CommitSHA, &release.Notes, &release.PublishedAt,
	)
	if err != nil {
		if isUniqueViolation(err) {
			return nil, ErrReleaseExists
		}
		return nil, fmt.Errorf("project: insert release: %w", err)
	}
	return release, nil
}

func (s *pgStore) releaseByVersion(ctx context.Context, q querier, projectID uuid.UUID, version int) (*Release, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	release := &Release{}
	err := q.QueryRow(ctx, `
		SELECT id, project_id, version, commit_sha, notes, published_at
		FROM project_releases WHERE project_id = $1 AND version = $2
	`, projectID, version).Scan(&release.ID, &release.ProjectID, &release.Version, &release.CommitSHA, &release.Notes, &release.PublishedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return release, nil
}

// releaseByCommit returns the release pinning one commit, or nil.
func (s *pgStore) releaseByCommit(ctx context.Context, q querier, projectID uuid.UUID, sha string) *Release {
	release := &Release{}
	err := q.QueryRow(ctx, `
		SELECT id, project_id, version, commit_sha, notes, published_at
		FROM project_releases WHERE project_id = $1 AND commit_sha = $2
	`, projectID, sha).Scan(&release.ID, &release.ProjectID, &release.Version, &release.CommitSHA, &release.Notes, &release.PublishedAt)
	if err != nil {
		return nil
	}
	return release
}

func (s *pgStore) nextReleaseVersion(ctx context.Context, tx pgx.Tx, projectID uuid.UUID) (int, error) {
	var version int
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(MAX(version), 0) + 1 FROM project_releases WHERE project_id = $1
	`, projectID).Scan(&version); err != nil {
		return 0, err
	}
	return version, nil
}

// autosaveRow is the persisted autosave shape.
type autosaveRow struct {
	Paths     []DraftPath
	Note      string
	UpdatedAt time.Time
}

func (s *pgStore) putAutosave(ctx context.Context, q querier, projectID uuid.UUID, input AutosaveInput) error {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return ErrNoDatabase
	}
	if _, err := q.Exec(ctx, `
		INSERT INTO project_autosaves (project_id, content, note)
		VALUES ($1, $2::jsonb, $3)
		ON CONFLICT (project_id) DO UPDATE
		SET content = EXCLUDED.content, note = EXCLUDED.note, updated_at = NOW()
	`, projectID, string(encodeDraftPaths(input.Paths)), input.Note); err != nil {
		return fmt.Errorf("project: autosave put: %w", err)
	}
	return nil
}

func (s *pgStore) autosave(ctx context.Context, q querier, projectID uuid.UUID) (*autosaveRow, error) {
	if s == nil || s.db == nil || s.db.Pool == nil {
		return nil, ErrNoDatabase
	}
	row := &autosaveRow{}
	var contentRaw []byte
	err := q.QueryRow(ctx, `
		SELECT content, note, updated_at FROM project_autosaves WHERE project_id = $1
	`, projectID).Scan(&contentRaw, &row.Note, &row.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("project: autosave read: %w", err)
	}
	row.Paths = decodeDraftPaths(contentRaw)
	return row, nil
}

var _ = time.Now // time import retained for row scans
