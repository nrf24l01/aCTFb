-- +goose Up
-- Agent pack slice S1: authoring projects, grants, drafts, commits and releases.
-- Additive only: existing deployment_templates/drafts/versions stay untouched and
-- keep their own native actfb.dev/v1alpha1 contracts.

CREATE TABLE projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    slug TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
    kind TEXT NOT NULL CHECK (kind IN ('TASK','PENTEST','ATTACK_DEFENSE','ENVIRONMENT','COMPONENT','TEST_SUITE')),
    access_scope TEXT NOT NULL CHECK (access_scope IN ('PRIVATE','BOARD_GROUP','PLATFORM_LIBRARY')),
    description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 20000),
    repo_path TEXT NOT NULL CHECK (char_length(repo_path) BETWEEN 1 AND 512),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    archived_at TIMESTAMPTZ,
    CHECK (archived_at IS NULL OR archived_at >= created_at)
);
CREATE UNIQUE INDEX projects_owner_slug_uq ON projects (owner_id, slug);
CREATE INDEX projects_owner_idx ON projects (owner_id, archived_at);

CREATE TABLE project_grants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    grantee_type TEXT NOT NULL CHECK (grantee_type IN ('USER','TEAM','AUDIENCE')),
    grantee_id UUID NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('USE','READ_SOURCE','EDIT','PUBLISH')),
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE UNIQUE INDEX project_grants_active_uq
    ON project_grants (project_id, grantee_type, grantee_id, level) WHERE revoked_at IS NULL;

CREATE TABLE project_drafts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL CHECK (revision >= 1),
    base_commit_sha TEXT CHECK (base_commit_sha ~ '^[A-Fa-f0-9]{40}$|^[A-Fa-f0-9]{64}$'),
    content JSONB NOT NULL DEFAULT '{}',
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE project_commits (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    commit_sha TEXT NOT NULL CHECK (commit_sha ~ '^[A-Fa-f0-9]{40}$|^[A-Fa-f0-9]{64}$'),
    base_release_version INTEGER,
    note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
    author_id UUID REFERENCES users(id) ON DELETE SET NULL,
    changed_paths JSONB NOT NULL DEFAULT '[]',
    tree_digest TEXT NOT NULL CHECK (char_length(tree_digest) BETWEEN 16 AND 128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX project_commits_sha_uq ON project_commits (project_id, commit_sha);
CREATE INDEX project_commits_project_idx ON project_commits (project_id, created_at);

CREATE TABLE project_releases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version >= 1),
    commit_sha TEXT NOT NULL CHECK (commit_sha ~ '^[A-Fa-f0-9]{40}$|^[A-Fa-f0-9]{64}$'),
    notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 20000),
    lock_digest JSONB NOT NULL DEFAULT '{}',
    published_by UUID REFERENCES users(id) ON DELETE SET NULL,
    published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX project_releases_version_uq ON project_releases (project_id, version);

CREATE TABLE project_autosaves (
    project_id UUID PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    content JSONB NOT NULL DEFAULT '[]',
    note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- +goose Down
DROP TABLE IF EXISTS project_autosaves;
DROP TABLE IF EXISTS project_releases;
DROP TABLE IF EXISTS project_commits;
DROP TABLE IF EXISTS project_drafts;
DROP TABLE IF EXISTS project_grants;
DROP TABLE IF EXISTS projects;
