package attackdefense

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
)

// ExecutorOptions bound one personal run executor.
type ExecutorOptions struct {
	// RepoRoot is the service-owned directory holding learner bare
	// repositories (same root the Git backend uses).
	RepoRoot string
	// MaxAttempts bounds deliberate reruns per assignment.
	MaxAttempts int
	// RunnerImage is the allowlisted checker image for personal suites.
	RunnerImage string
	// Timeout bounds one checker execution.
	Timeout time.Duration
}

// PersonalRunExecutor processes QUEUED personal attempts: it materializes the
// learner's repository at the pinned commit, runs the preapproved assessment
// suite through the isolated checker, awards through the canonical ledger,
// and seals the attempt PASSED/FAILED. Push never reaches this path.
type PersonalRunExecutor struct {
	service *Service
	store   *Store
	checker Checker
	options ExecutorOptions
}

// NewPersonalRunExecutor wires the executor.
func NewPersonalRunExecutor(service *Service, store *Store, checker Checker, options ExecutorOptions) *PersonalRunExecutor {
	if options.Timeout <= 0 {
		options.Timeout = 10 * time.Minute
	}
	if options.MaxAttempts <= 0 {
		options.MaxAttempts = 5
	}
	return &PersonalRunExecutor{service: service, store: store, checker: checker, options: options}
}

// ProcessOne processes at most one QUEUED personal attempt. A suite failure
// is an expected outcome (the attempt seals FAILED); infrastructure errors
// return to the caller.
func (e *PersonalRunExecutor) ProcessOne(ctx context.Context) error {
	claim, err := e.store.claimPersonalAttempt(ctx)
	if err != nil {
		return fmt.Errorf("attackdefense: claim personal attempt: %w", err)
	}
	if claim == nil {
		return nil
	}
	// Seal a terminal state no matter what happens below; infrastructure
	// failures carry no penalty but the attempt must not stay RUNNING.
	result, verdictErr := e.execute(ctx, claim)
	status := "FAILED"
	if verdictErr == nil && result.passed {
		status = "PASSED"
	}
	if sealErr := e.store.sealPersonalAttempt(ctx, claim, status, result.safeResult, result.checkerLogs, verdictErr); sealErr != nil {
		return fmt.Errorf("attackdefense: seal personal attempt: %w", sealErr)
	}
	// An infrastructure failure leaves the run without a verdict; seal the
	// run too so no dispatch stays RUNNING forever (the attempt and the run
	// are one logical execution).
	if verdictErr != nil {
		if _, runErr := e.store.MarkRunError(ctx, claim.RunID, "CHECKER_FAILED"); runErr != nil {
			return fmt.Errorf("attackdefense: mark run error after infra failure: %w", runErr)
		}
	}
	return nil
}

// personalClaim is one claimed attempt with everything the executor needs.
type personalClaim struct {
	AttemptID   uuid.UUID
	AttemptNo   int
	Assignment  *PersonalAssignment
	CommitSHA   string
	ModuleID    uuid.UUID
	RepoID      string
	CheckoutDir string
}

// personalExecutionResult is the sealed outcome.
type personalExecutionResult struct {
	passed      bool
	safeResult  *SafePersonalResult
	checkerLogs []string
}

// SafePersonalResult is the learner-visible projection: group statuses only —
// no hidden identifiers, logs, stack traces or private totals.
type SafePersonalResult struct {
	Groups []SafePersonalGroup `json:"groups"`
}

// SafePersonalGroup is one suite group.
type SafePersonalGroup struct {
	ID     string `json:"id"`
	Status string `json:"status"`
}

// execute materializes the pinned commit, runs the isolated checker, and
// awards through the canonical ledger.
func (e *PersonalRunExecutor) execute(ctx context.Context, claim *personalAttemptClaim) (personalExecutionResult, error) {
	result := personalExecutionResult{}

	// Materialize the pinned commit into a sanitized checkout (no .git, no
	// hidden refs) for the checker's read-only mount.
	// The bare repository lives under the configured root: RepoID is the
	// opaque id, the directory is <root>/<repoID>.git (review Critical 1 —
	// the claim never carried a directory and the archive ran against an
	// empty git-dir).
	if strings.TrimSpace(e.options.RepoRoot) == "" {
		return result, fmt.Errorf("attackdefense: no personal repository root configured")
	}
	gitDir := filepath.Join(e.options.RepoRoot, claim.RepoID+".git")
	checkoutDir, cleanup, err := materializeCheckout(ctx, gitDir, claim.CommitSHA)
	defer cleanup()
	if err != nil {
		return result, fmt.Errorf("checkout: %w", err)
	}

	// The suite's vulnerability list is the module's declared objectives —
	// never learner-visible data.
	vulns, err := e.store.personalSuiteVulnerabilities(ctx, claim.ModuleID)
	if err != nil {
		return result, err
	}

	// Run the preapproved assessment through the isolated checker: no
	// network, read-only checkouts, bounded output. Kind comes from the
	// attempt row: EXPLOIT proves the learner can trigger the flaw in their
	// own copy; PATCH proves the flaw is fixed and regression still passes.
	// Runner selection is per module: a configured compute integration
	// executes the checker on that runner machine through the Engine API
	// (archive-endpoint checkout delivery, no host bind mounts); otherwise
	// the executor's checker (the worker's local docker CLI) runs it.
	image := e.options.RunnerImage
	checker := e.checker
	if resolved, resolveErr := e.service.checkerFor(ctx, claim.ModuleID); resolveErr == nil {
		if resolved.Checker != nil {
			checker = resolved.Checker
		}
		if resolved.Image != "" {
			image = resolved.Image
		}
	} else if !errors.Is(resolveErr, ErrConfigNotFound) {
		return result, fmt.Errorf("runner resolution: %w", resolveErr)
	}
	checkResult, checkErr := checker.Check(ctx, CheckRequest{
		RunID:           claim.AttemptID,
		Kind:            claim.Kind,
		Image:           image,
		SourceDir:       checkoutDir,
		ExploitDir:      checkoutDir,
		Vulnerabilities: vulns,
		Timeout:         e.options.Timeout,
	})
	// Sanitized checker logs persist for instructor diagnostics regardless of
	// the outcome.
	result.checkerLogs = checkResult.Logs
	if checkErr != nil {
		return result, fmt.Errorf("checker: %w", checkErr)
	}

	// The scorer chooses points from the instructor's immutable policy: the
	// learner process cannot award arbitrary points.
	awards, passed := e.score(claim, vulns, checkResult.Verdict)
	result.passed = passed

	// Award through the canonical ledger (idempotent per
	// subject×vulnerability×kind — replay can never double-award).
	if err := e.store.recordPersonalAwards(ctx, claim, awards); err != nil {
		return result, err
	}

	result.safeResult = &SafePersonalResult{Groups: []SafePersonalGroup{
		{ID: "personal-functional", Status: map[bool]string{true: "PASSED", false: "FAILED"}[passed]},
	}}
	return result, nil
}

// score maps the checker verdict onto the instructor's award policy. EXPLOIT
// awards exploit points when the learner reproduced the flaw; PATCH awards
// patch points when the flaw is fixed AND the regression suite still passes.
func (e *PersonalRunExecutor) score(claim *personalAttemptClaim, vulns []CheckerVulnerability, verdict Verdict) ([]PersonalAward, bool) {
	awards := []PersonalAward{}
	allPassed := len(verdict.Vulnerabilities) > 0
	for _, v := range verdict.Vulnerabilities {
		var matched *CheckerVulnerability
		for i := range vulns {
			if vulns[i].Key == v.Key {
				matched = &vulns[i]
				break
			}
		}
		if matched == nil {
			continue // the checker named an undeclared vulnerability: ignored
		}
		if v.Status == "PASSED" && v.SecurityFixed != nil && *v.SecurityFixed {
			if claim.Kind == RunKindPatch {
				if v.RegressionPassed != nil && *v.RegressionPassed {
					awards = append(awards, PersonalAward{
						VulnID: matched.ID, Kind: RunKindPatch, Points: matched.PatchPoints,
					})
				} else {
					allPassed = false
				}
			} else {
				awards = append(awards, PersonalAward{
					VulnID: matched.ID, Kind: RunKindExploit, Points: matched.ExploitPoints,
				})
			}
		} else {
			allPassed = false
		}
	}
	return awards, allPassed
}

// materializeCheckout creates a sanitized checkout of the pinned commit: git
// archive from the bare repository, no .git internals, no hidden refs.
func materializeCheckout(ctx context.Context, repoDir, commitSHA string) (string, func(), error) {
	work, err := osMkdirTemp()
	if err != nil {
		return "", func() {}, err
	}
	cleanup := func() { osRemoveAll(work) }
	if err := gitArchiveCheckout(ctx, repoDir, commitSHA, work); err != nil {
		cleanup()
		return "", cleanup, err
	}
	// The checker container reads the checkout as an unprivileged user
	// (65534). os.MkdirTemp creates 0700, which that user cannot traverse:
	// every lookup inside the mount would fail with permission denied and
	// every suite would report missing files. Traversal only — committed file
	// modes are preserved as pinned.
	if err := osChmodTree(work); err != nil {
		cleanup()
		return "", cleanup, err
	}
	return work, cleanup, nil
}

// osChmodTree makes the checkout's directory chain traversable (o+rx) without
// touching file contents or modes below the committed tree.
func osChmodTree(root string) error {
	return filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		mode := info.Mode().Perm()
		if mode&0o055 != 0o055 {
			return os.Chmod(path, mode|0o055)
		}
		return nil
	})
}

// gitArchiveCheckout materializes one commit's tree via git archive with a
// fixed argv into the destination directory. Git failures are errors — an
// archive that produces zero entries or exits nonzero is never silently
// treated as an empty tree (review Critical 1).
func gitArchiveCheckout(ctx context.Context, repoDir, commitSHA, dest string) error {
	if !validCommitSHAPattern(commitSHA) {
		return fmt.Errorf("attackdefense: pinned commit %q is not a valid sha", commitSHA)
	}
	if info, err := os.Stat(repoDir); err != nil || !info.IsDir() {
		return fmt.Errorf("attackdefense: repository %q is missing or not a directory", repoDir)
	}
	cmd := gitCommand(ctx, repoDir, "archive", "--format=tar", commitSHA)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return fmt.Errorf("attackdefense: archive pipe: %w", err)
	}
	var stderr strings.Builder
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("attackdefense: archive start: %w", err)
	}
	entries, extractErr := extractTarTo(dest, stdout)
	waitErr := cmd.Wait()
	if extractErr != nil {
		return fmt.Errorf("attackdefense: archive extract: %w (git: %s)", extractErr, sanitizeDiagnostic(errors.New(strings.TrimSpace(stderr.String()))))
	}
	if waitErr != nil {
		return fmt.Errorf("attackdefense: archive of %s failed: %s", shortSHA(commitSHA), sanitizeDiagnostic(errors.New(strings.TrimSpace(stderr.String()))))
	}
	if entries == 0 {
		return fmt.Errorf("attackdefense: archive of %s produced no entries; the pinned commit has no tree", shortSHA(commitSHA))
	}
	return nil
}

// validCommitSHAPattern guards the pinned commit before it reaches git argv.
func validCommitSHAPattern(sha string) bool {
	if len(sha) != 40 && len(sha) != 64 {
		return false
	}
	for _, r := range sha {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F')) {
			return false
		}
	}
	return true
}

var errNoAttempts = errors.New("attackdefense: no queued personal attempts")
var _ = strings.TrimSpace
