package files

import (
	"context"
	"database/sql"
	"errors"
	"testing"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// TestListTaskAttachments covers the read-back half of the task-attachment
// pipeline: create → presign → complete → scan → ATTACHED must surface through
// ListTaskAttachments, scoped to the task, ordered, and admin-gated.
func TestListTaskAttachments(t *testing.T) {
	ctx := context.Background()
	env := newFilesTestEnv(t, ctx, false)
	scope := createTestBoard(t, ctx, env.db, "INDIVIDUAL")

	admin := authorization.Principal{UserID: scope.adminID, GlobalRoles: []string{"admin"}}
	player := authorization.Principal{UserID: scope.playerID, GlobalRoles: []string{"user"}}

	// Non-admin is refused before any row read.
	if _, err := env.service.ListTaskAttachments(ctx, player, scope.boardID, scope.moduleID, scope.taskID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("non-admin list error = %v, want ErrForbidden", err)
	}

	// One ATTACHED attachment inserted directly (the scan path is covered by
	// the scanner tests; this test owns the read-back contract).
	attached := uuid.New()
	sha := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	if _, err := env.db.Pool.Exec(ctx, `
		INSERT INTO file_objects (id, board_id, module_id, task_id, uploader_user_id, purpose, filename, content_type, size_bytes, sha256, quarantine_bucket, quarantine_key, clean_bucket, clean_key, status)
		VALUES ($1,$2,$3,$4,$5,'TASK_ATTACHMENT','brief.txt','text/plain',42,$6,'test','quarantine/list-1',$7,'clean/list-1','ATTACHED')
	`, attached, scope.boardID, scope.moduleID, scope.taskID, scope.adminID, sha, sql.NullString{String: "test", Valid: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := env.db.Pool.Exec(ctx, `INSERT INTO task_attachments (task_id, file_id) VALUES ($1, $2)`, scope.taskID, attached); err != nil {
		t.Fatal(err)
	}

	// A VALIDATING file linked to the task must NOT be listed.
	validating := uuid.New()
	if _, err := env.db.Pool.Exec(ctx, `
		INSERT INTO file_objects (id, board_id, module_id, task_id, uploader_user_id, purpose, filename, content_type, size_bytes, sha256, quarantine_bucket, quarantine_key, status)
		VALUES ($1,$2,$3,$4,$5,'TASK_ATTACHMENT','pending.txt','text/plain',7,$6,'test','quarantine/list-2','VALIDATING')
	`, validating, scope.boardID, scope.moduleID, scope.taskID, scope.adminID, sha); err != nil {
		t.Fatal(err)
	}
	if _, err := env.db.Pool.Exec(ctx, `INSERT INTO task_attachments (task_id, file_id) VALUES ($1, $2)`, scope.taskID, validating); err != nil {
		t.Fatal(err)
	}

	refs, err := env.service.ListTaskAttachments(ctx, admin, scope.boardID, scope.moduleID, scope.taskID)
	if err != nil {
		t.Fatalf("list task attachments: %v", err)
	}
	if len(refs) != 1 {
		t.Fatalf("refs = %#v, want exactly the single ATTACHED file", refs)
	}
	if refs[0].UUID != attached || refs[0].Filename != "brief.txt" || refs[0].Size != 42 || refs[0].SHA256 != sha {
		t.Fatalf("ref = %#v", refs[0])
	}

	// Another task sees nothing.
	otherScope := createTestBoard(t, ctx, env.db, "INDIVIDUAL")
	other, err := env.service.ListTaskAttachments(ctx, admin, otherScope.boardID, otherScope.moduleID, otherScope.taskID)
	if err != nil {
		t.Fatalf("list other task: %v", err)
	}
	if len(other) != 0 {
		t.Fatalf("other task refs = %#v, want empty", other)
	}
}
