// Package project owns authoring projects: private bare Git repositories,
// shared drafts, numbered releases and archive normalization. It is additive
// to internal/deployment and never rewrites native template history.
//
// The Git layer talks to the git CLI with fixed argument vectors, an explicit
// working directory (--git-dir), a sanitized environment and no author hooks,
// submodules, filters or credential inheritance. Everything is local: no
// external Git server is required for authoring.
package project

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// CommitFile is one file in a commit tree. Mode is the exact Git file mode:
// only "100644" (regular) and "100755" (executable) are accepted; symlinks,
// gitlinks and special modes are rejected before any bytes reach Git.
type CommitFile struct {
	Path    string
	Mode    string
	Content []byte
}

// CommitInput describes one atomic commit. Files are added/updated, Deletes
// remove paths; empty trees skip the commit (head stays unchanged).
type CommitInput struct {
	Note    string
	Files   []CommitFile
	Deletes []string
}

// RepoCommit is one row of repository history (newest first).
type RepoCommit struct {
	SHA  string
	Note string
	Time time.Time
}

// ErrConflict reports an expected-old-ref mismatch (compare-and-swap failure).
var ErrConflict = errors.New("project: expected head does not match repository")

// IsConflict reports whether err is a compare-and-swap conflict.
func IsConflict(err error) bool { return errors.Is(err, ErrConflict) }

// RepoStore manages bare repositories below a fixed root directory.
// Repo names are validated slugs; paths are always constructed from the
// validated name, never from user-supplied path fragments.
type RepoStore struct {
	root string
}

// NewRepoStore creates the repository root. Root must be a plain directory
// path owned by the service account; it is created with 0700 permissions.
func NewRepoStore(root string) (*RepoStore, error) {
	cleaned := filepath.Clean(root)
	if cleaned == "" || cleaned == "." || cleaned == "/" {
		return nil, fmt.Errorf("project: unsafe repository root %q", root)
	}
	if err := os.MkdirAll(cleaned, 0o700); err != nil {
		return nil, fmt.Errorf("project: create repo root: %w", err)
	}
	return &RepoStore{root: cleaned}, nil
}

// Root returns the repository root directory.
func (s *RepoStore) Root() string { return s.root }

// validateName guards against traversal and shell metacharacters. Only
// lowercase slugs with digits and dashes are accepted (same shape as project
// slugs), so the gitDir join can never escape the root.
func validateName(name string) error {
	if name == "" || len(name) > 64 {
		return fmt.Errorf("project: invalid repo name %q", name)
	}
	for _, r := range name {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' {
			continue
		}
		return fmt.Errorf("project: invalid repo name %q", name)
	}
	return nil
}

// gitDir returns the absolute bare-repository directory for one name.
func (s *RepoStore) gitDir(name string) (string, error) {
	if err := validateName(name); err != nil {
		return "", err
	}
	return filepath.Join(s.root, name+".git"), nil
}

// gitEnv is the sanitized environment for every Git invocation: a fixed PATH,
// no terminal prompts, no credential inheritance and no global/system config
// that could smuggle hooks or filters. Author identity is pinned explicitly.
func gitEnv() []string {
	return []string{
		"PATH=/usr/bin:/bin",
		"HOME=" + tempCleanHome(),
		"GIT_CONFIG_GLOBAL=/dev/null",
		"GIT_CONFIG_SYSTEM=/dev/null",
		"GIT_TERMINAL_PROMPT=0",
		"GIT_CONFIG_NOSYSTEM=1",
		"LC_ALL=C",
	}
}

// tempCleanHome returns a stable, empty HOME so Git never reads real user
// configuration. The directory is created once per store on demand.
func tempCleanHome() string {
	dir := os.TempDir() + "/actfb-project-git-home"
	_ = os.MkdirAll(dir, 0o700)
	return dir
}

// run executes one fixed-argument git command against one repository. argv is
// never built through a shell; stdin is empty; output is bounded by the caller
// reading it fully (git commands here produce small outputs).
func (s *RepoStore) run(ctx context.Context, dir string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.Env = gitEnv()
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if message == "" {
			message = strings.TrimSpace(stdout.String())
		}
		if message == "" {
			message = err.Error()
		}
		return "", fmt.Errorf("project: git %s: %s", strings.Join(args, " "), message)
	}
	return strings.TrimSpace(stdout.String()), nil
}

// Init creates one bare repository with receive-time fsck enabled, no hooks
// directory content and a fresh object database.
func (s *RepoStore) Init(name string) error {
	dir, err := s.gitDir(name)
	if err != nil {
		return err
	}
	if _, err := os.Stat(dir); err == nil {
		return fmt.Errorf("project: repository %q already exists", name)
	}
	if _, err := s.run(context.Background(), s.root, "init", "--bare", "--initial-branch=main", dir); err != nil {
		return err
	}
	// Fixtures: fsck on receive, no hooks, deny destructive ref updates.
	config := [][]string{
		{"core.sharedRepository", "0"},
		{"receive.fsckObjects", "true"},
		{"receive.denyDeletes", "true"},
		{"receive.denyNonFastForwards", "true"},
	}
	for _, kv := range config {
		if _, err := s.run(context.Background(), dir, "config", kv[0], kv[1]); err != nil {
			return err
		}
	}
	// Remove the sample hooks entirely: no author hooks may ever run.
	hooks := filepath.Join(dir, "hooks")
	if entries, err := os.ReadDir(hooks); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".sample") {
				_ = os.Remove(filepath.Join(hooks, entry.Name()))
			}
		}
	}
	return nil
}

// normalizePath canonicalizes one harmless leading ./ and rejects everything
// outside a project tree: absolute paths, Windows drive letters, traversal and
// paths escaping the root.
func normalizePath(p string) (string, error) {
	trimmed := strings.TrimPrefix(p, "./")
	if trimmed == "" || trimmed == "." {
		return "", fmt.Errorf("project: empty path %q", p)
	}
	if strings.HasPrefix(trimmed, "/") || strings.Contains(trimmed, "\\") {
		return "", fmt.Errorf("project: unsafe path %q", p)
	}
	if len(trimmed) > 255 || strings.Count(trimmed, "/") > 16 {
		return "", fmt.Errorf("project: path too deep or long %q", p)
	}
	cleaned := filepath.Clean(trimmed)
	if cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("project: path traversal %q", p)
	}
	// Every path segment: a nested a/.git/x is reserved exactly like a
	// top-level .git (aligned with archive.go).
	for _, segment := range strings.Split(cleaned, "/") {
		if segment == ".git" {
			return "", fmt.Errorf("project: .git path %q is reserved", p)
		}
	}
	return cleaned, nil
}

// validateMode accepts only the two safe regular-file modes.
func validateMode(mode string) error {
	if mode != "100644" && mode != "100755" {
		return fmt.Errorf("project: unsupported file mode %q", mode)
	}
	return nil
}

// treeFromInput builds the full target tree for a commit: current head's tree
// plus adds/updates minus deletes. A base tree of nil means empty.
func (s *RepoStore) treeFromInput(ctx context.Context, name string, input CommitInput, baseTree map[string]CommitFile) (map[string]CommitFile, error) {
	tree := make(map[string]CommitFile, len(baseTree)+len(input.Files))
	for path, file := range baseTree {
		tree[path] = file
	}
	for _, deletePath := range input.Deletes {
		clean, err := normalizePath(deletePath)
		if err != nil {
			return nil, err
		}
		delete(tree, clean)
	}
	for _, file := range input.Files {
		clean, err := normalizePath(file.Path)
		if err != nil {
			return nil, err
		}
		if err := validateMode(file.Mode); err != nil {
			return nil, err
		}
		tree[clean] = CommitFile{Path: clean, Mode: file.Mode, Content: file.Content}
	}
	return tree, nil
}

// sameTree reports whether the target tree matches the current head tree, so
// empty commits can be skipped.
func sameTree(a, b map[string]CommitFile) bool {
	if len(a) != len(b) {
		return false
	}
	for path, fa := range a {
		fb, ok := b[path]
		if !ok || fa.Mode != fb.Mode || !bytes.Equal(fa.Content, fb.Content) {
			return false
		}
	}
	return true
}

// runRaw executes one fixed-argument git command and returns stdout bytes
// unmodified (no trimming) so binary blob content survives round-trips.
func (s *RepoStore) runRaw(ctx context.Context, dir string, stdin []byte, args ...string) ([]byte, error) {
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.Env = gitEnv()
	if stdin != nil {
		cmd.Stdin = bytes.NewReader(stdin)
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if message == "" {
			message = err.Error()
		}
		return nil, fmt.Errorf("project: git %s: %s", strings.Join(args, " "), message)
	}
	return stdout.Bytes(), nil
}

// writeTree materializes the tree with git plumbing (hash-object + update-index
// against a temporary index) and returns the tree digest.
func (s *RepoStore) writeTree(ctx context.Context, dir string, tree map[string]CommitFile) (string, error) {
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)

	// The temporary index lives outside the object database and is selected
	// through GIT_INDEX_FILE for each plumbing call.
	index := filepath.Join(dir, "actfb-index")
	_ = os.Remove(index)
	defer os.Remove(index)
	indexEnv := "GIT_INDEX_FILE=" + index

	write := func(stdin []byte, args ...string) (string, error) {
		cmd := exec.CommandContext(ctx, "git", args...)
		cmd.Dir = dir
		cmd.Env = append(gitEnv(), indexEnv)
		if stdin != nil {
			cmd.Stdin = bytes.NewReader(stdin)
		}
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		if err := cmd.Run(); err != nil {
			message := strings.TrimSpace(stderr.String())
			if message == "" {
				message = err.Error()
			}
			return "", fmt.Errorf("project: git %s: %s", strings.Join(args, " "), message)
		}
		return strings.TrimSpace(stdout.String()), nil
	}

	for _, path := range paths {
		file := tree[path]
		hash, err := write(file.Content, "hash-object", "-w", "--stdin")
		if err != nil {
			return "", err
		}
		if _, err := write(nil, "update-index", "--add", "--cacheinfo", file.Mode+","+hash+","+path); err != nil {
			return "", err
		}
	}
	return write(nil, "write-tree")
}

// CommitTree creates a commit on main from the input tree. The note becomes
// the commit message; author identity is pinned (no ambient identity).
func (s *RepoStore) CommitTree(ctx context.Context, name string, input CommitInput) (string, error) {
	dir, err := s.gitDir(name)
	if err != nil {
		return "", err
	}
	base, err := s.readTreeAt(ctx, dir, "main")
	if err != nil {
		return "", err
	}
	tree, err := s.treeFromInput(ctx, name, input, base)
	if err != nil {
		return "", err
	}
	return s.commitTree(ctx, dir, tree, input.Note)
}

// CommitTreeCAS commits only when main still points at expectedHead
// (compare-and-swap). A mismatch returns ErrConflict and changes nothing.
func (s *RepoStore) CommitTreeCAS(ctx context.Context, name, expectedHead string, input CommitInput) (string, error) {
	dir, err := s.gitDir(name)
	if err != nil {
		return "", err
	}
	current, err := s.Head(ctx, name)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	if expectedHead == "" {
		expectedHead = current
	} else if current != expectedHead {
		return "", fmt.Errorf("%w: head %q != expected %q", ErrConflict, current, expectedHead)
	}
	base, err := s.readTreeAt(ctx, dir, "main")
	if err != nil {
		return "", err
	}
	tree, err := s.treeFromInput(ctx, name, input, base)
	if err != nil {
		return "", err
	}
	if expectedHead != "" && sameTree(tree, base) {
		// Skip empty commits: the head stays unchanged.
		return expectedHead, nil
	}
	return s.commitTree(ctx, dir, tree, input.Note)
}

// commitTree writes the tree and builds the commit object.
func (s *RepoStore) commitTree(ctx context.Context, dir string, tree map[string]CommitFile, note string) (string, error) {
	treeID, err := s.writeTree(ctx, dir, tree)
	if err != nil {
		return "", err
	}
	if note == "" {
		note = "(no note)"
	}
	messageFile := filepath.Join(dir, "actfb-message")
	if err := os.WriteFile(messageFile, []byte(note), 0o600); err != nil {
		return "", fmt.Errorf("project: write message: %w", err)
	}
	defer os.Remove(messageFile)
	parent := ""
	if head, headErr := s.run(ctx, dir, "rev-parse", "--verify", "main"); headErr == nil {
		parent = strings.TrimSpace(head)
	}
	args := []string{"commit-tree", treeID, "-F", messageFile}
	if parent != "" {
		args = append(args, "-p", parent)
	}
	// Author/committer identity is pinned through the Git environment; commit-tree
	// reads it from GIT_AUTHOR_*/GIT_COMMITTER_*, never from ambient config.
	env := append(gitEnv(),
		"GIT_AUTHOR_NAME=actfb",
		"GIT_AUTHOR_EMAIL=actfb@localhost",
		"GIT_COMMITTER_NAME=actfb",
		"GIT_COMMITTER_EMAIL=actfb@localhost",
	)
	cmd := exec.CommandContext(ctx, "git", args...)
	cmd.Dir = dir
	cmd.Env = env
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if message == "" {
			message = err.Error()
		}
		return "", fmt.Errorf("project: git %s: %s", strings.Join(args, " "), message)
	}
	sha := strings.TrimSpace(stdout.String())
	if err := s.updateRef(ctx, dir, sha); err != nil {
		return "", err
	}
	return sha, nil
}

// updateRef advances main. The caller serializes concurrent commits through
// the expected-head CAS or the project draft lock; update-ref is the final
// atomic step.
func (s *RepoStore) updateRef(ctx context.Context, dir, sha string) error {
	_, err := s.run(ctx, dir, "update-ref", "refs/heads/main", sha)
	return err
}

// Head returns the current main commit, or os.ErrNotExist when the repository
// has no commits yet.
func (s *RepoStore) Head(ctx context.Context, name string) (string, error) {
	dir, err := s.gitDir(name)
	if err != nil {
		return "", err
	}
	sha, err := s.run(ctx, dir, "rev-parse", "--verify", "main")
	if err != nil {
		if strings.Contains(err.Error(), "ambiguous argument") || strings.Contains(err.Error(), "not found") {
			return "", os.ErrNotExist
		}
		return "", err
	}
	return sha, nil
}

// History lists commits newest-first up to limit.
func (s *RepoStore) History(ctx context.Context, name string, limit int) ([]RepoCommit, error) {
	dir, err := s.gitDir(name)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 1000 {
		limit = 100
	}
	out, err := s.run(ctx, dir, "log", "--format=%H%x00%s%x00%aI", "-n", fmt.Sprintf("%d", limit), "main")
	if err != nil {
		if strings.Contains(err.Error(), "bad revision") || strings.Contains(err.Error(), "does not have any commits yet") {
			return nil, nil
		}
		return nil, err
	}
	records := make([]RepoCommit, 0, 8)
	for _, line := range strings.Split(out, "\n") {
		parts := strings.SplitN(line, "\x00", 3)
		if len(parts) != 3 || parts[0] == "" {
			continue
		}
		ts, _ := time.Parse(time.RFC3339, parts[2])
		records = append(records, RepoCommit{SHA: parts[0], Note: parts[1], Time: ts})
	}
	return records, nil
}

// ReadTree reads the tree of one commit as path → file.
func (s *RepoStore) ReadTree(ctx context.Context, name, commit string) (map[string]CommitFile, error) {
	dir, err := s.gitDir(name)
	if err != nil {
		return nil, err
	}
	return s.readTreeAt(ctx, dir, commit)
}

// readTreeAt materializes one revision's tree with ls-tree -r -z.
func (s *RepoStore) readTreeAt(ctx context.Context, dir, revision string) (map[string]CommitFile, error) {
	// Verify the revision resolves; empty repository → nil tree.
	if _, err := s.run(ctx, dir, "rev-parse", "--verify", revision+"^{tree}"); err != nil {
		return nil, nil
	}
	out, err := s.run(ctx, dir, "ls-tree", "-r", "-z", revision)
	if err != nil {
		return nil, err
	}
	tree := make(map[string]CommitFile)
	for _, entry := range strings.Split(out, "\x00") {
		if entry == "" {
			continue
		}
		meta, path, found := strings.Cut(entry, "\t")
		if !found {
			continue
		}
		fields := strings.Fields(meta)
		if len(fields) != 3 || fields[1] != "blob" {
			continue
		}
		mode, sha := fields[0], fields[2]
		content, err := s.runRaw(ctx, dir, nil, "cat-file", "blob", sha)
		if err != nil {
			return nil, err
		}
		tree[path] = CommitFile{Path: path, Mode: mode, Content: content}
	}
	return tree, nil
}
