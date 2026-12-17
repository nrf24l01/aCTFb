package attackdefense

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// gitInitBare creates one bare repository with receive-time fsck, no hooks
// and destructive ref updates denied. Fixed argv, sanitized environment.
func gitInitBare(gitDir string) (string, error) {
	// An existing directory is only reusable when it is actually a bare
	// repository (HEAD present): a leftover partial-provisioning directory
	// must be re-initialized, never silently reused (found via the executor
	// checkout test).
	if info, err := os.Stat(filepath.Join(gitDir, "HEAD")); err == nil && !info.IsDir() {
		return gitDir, nil
	}
	if err := os.MkdirAll(strings.TrimSuffix(gitDir, "/"), 0o700); err != nil {
		return "", err
	}
	cmd := exec.Command("git", "init", "--bare", "--initial-branch=main", gitDir)
	cmd.Env = gitEnv()
	if out, err := cmd.CombinedOutput(); err != nil {
		return "", err
	} else {
		_ = out
	}
	for _, kv := range [][2]string{
		{"receive.fsckObjects", "true"},
		{"receive.denyDeletes", "true"},
		{"receive.denyNonFastForwards", "true"},
		{"core.sharedRepository", "0"},
	} {
		cfg := exec.Command("git", "--git-dir="+gitDir, "config", kv[0], kv[1])
		cfg.Env = gitEnv()
		if err := cfg.Run(); err != nil {
			return "", err
		}
	}
	return gitDir, nil
}

// gitEnv is the sanitized environment for repository-admin git calls.
func gitEnv() []string {
	return []string{
		"PATH=/usr/bin:/bin:/usr/local/bin",
		"HOME=" + os.TempDir() + "/actfb-ad-git-home",
		"GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_CONFIG_SYSTEM=/dev/null",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_CONFIG_NOSYSTEM=1",
		"LC_ALL=C",
	}
}

// recordPersonalPush updates the assignment head and writes the audit event.
// No build, run, score change or test dispatch follows a personal push.
func (st *Store) recordPersonalPush(ctx context.Context, repoID, head string) error {
	if st == nil || st.db == nil || st.db.Pool == nil {
		return ErrNotFound
	}
	tag, err := st.db.Pool.Exec(ctx, `
		UPDATE ad_personal_assignments SET head_sha = $2 WHERE repo_id = $1 AND status = 'ACTIVE'
	`, repoID, head)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrForbidden
	}
	// Audit trail: actor resolution rides the assignment owner.
	var userID []byte
	if err := st.db.Pool.QueryRow(ctx, `SELECT user_id FROM ad_personal_assignments WHERE repo_id = $1`, repoID).Scan(&userID); err != nil {
		return err
	}
	var userUUID [16]byte
	copy(userUUID[:], userID)
	_, err = st.db.Pool.Exec(ctx, `
		INSERT INTO audit_events (actor_user_id, action, resource_type, resource_id, details)
		VALUES ($1, 'ad.personal.push', 'ad_personal_assignment', $2, $3::jsonb)
	`, uuidBytes(userUUID), assignmentIDForRepo(ctx, st, repoID), []byte("{}"))
	if err != nil {
		// The head update is authoritative; an audit write failure must not
		// roll the push back silently, so surface it.
		return err
	}
	return nil
}

func uuidBytes(b [16]byte) []byte { return b[:] }

// assignmentIDForRepo resolves the assignment row id for audit referencing.
func assignmentIDForRepo(ctx context.Context, st *Store, repoID string) []byte {
	var id []byte
	_ = st.db.Pool.QueryRow(ctx, `SELECT id FROM ad_personal_assignments WHERE repo_id = $1`, repoID).Scan(&id)
	return id
}
