-- +goose Up
-- V4 First Blood: exactly one achievement owner per eligible task.
-- The INSERT ... ON CONFLICT (task_id) DO NOTHING ... RETURNING arbiter inside
-- the submission accept transaction decides the single winner atomically.
-- Manual-review and extension-checker submissions are excluded by default.
CREATE TABLE task_first_blood (
    task_id uuid PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    module_id uuid NOT NULL,
    subject_type text NOT NULL,
    subject_id uuid NOT NULL,
    user_id uuid NOT NULL,
    submission_id uuid NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
    awarded_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_task_first_blood_board ON task_first_blood(board_id);
CREATE INDEX idx_task_first_blood_subject ON task_first_blood(subject_type, subject_id);

-- +goose Down
DROP TABLE IF EXISTS task_first_blood;
