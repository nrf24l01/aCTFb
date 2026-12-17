-- +goose Up
-- Agent pack keystone slice: native materializations of project releases and
-- board/module bindings to an exact release. A published release materializes
-- into one native deployment template version per target kind; board bindings
-- reference the immutable release, never a mutable draft.

CREATE TABLE project_release_materializations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    release_id UUID NOT NULL REFERENCES project_releases(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('VM','CONTAINER')),
    deployment_template_version_id UUID NOT NULL REFERENCES deployment_template_versions(id) ON DELETE RESTRICT,
    manifest_digest TEXT NOT NULL CHECK (manifest_digest ~ '^sha256:[a-f0-9]{64}$'),
    capabilities JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (release_id, kind)
);
CREATE INDEX project_release_materializations_release_idx
    ON project_release_materializations (release_id, kind);

CREATE TABLE project_release_bindings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    release_id UUID NOT NULL REFERENCES project_releases(id) ON DELETE CASCADE,
    board_id UUID NOT NULL,
    module_id UUID NOT NULL,
    bound_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    overrides JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (release_id, module_id),
    FOREIGN KEY (board_id, module_id) REFERENCES modules(board_id, id) ON DELETE CASCADE
);
CREATE INDEX project_release_bindings_board_idx
    ON project_release_bindings (board_id, created_at);

-- +goose Down
DROP TABLE IF EXISTS project_release_bindings;
DROP TABLE IF EXISTS project_release_materializations;
