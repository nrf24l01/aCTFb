package attackdefense

import (
	"context"
	"time"
)

// ProcessPersonalAttempts claims and processes up to limit QUEUED personal
// attempts. Called by the AD worker's reconciliation loop (and testable
// directly): push never reaches this path — only the manual Run tests
// dispatch creates QUEUED attempts.
func (s *Service) ProcessPersonalAttempts(ctx context.Context, limit int) (int, error) {
	executor := NewPersonalRunExecutor(s, s.store, s.checker, ExecutorOptions{
		RepoRoot:    s.personalRepoRoot,
		RunnerImage: s.personalRunnerImage,
		MaxAttempts: 5,
	})
	processed := 0
	for i := 0; i < limit; i++ {
		// ProcessOne claims at most one attempt; a nil claim means the queue
		// is empty for now.
		queued, err := s.store.hasQueuedPersonalAttempt(ctx)
		if err != nil {
			return processed, err
		}
		if !queued {
			return processed, nil
		}
		if err := executor.ProcessOne(ctx); err != nil {
			return processed, err
		}
		processed++
		// Bound the loop's wall time indirectly: each attempt runs the
		// checker under its own timeout.
	}
	return processed, nil
}

// WithPersonalRepoRoot wires the learner-repository root (the same root the
// backend's Git backend uses) so the executor can archive pinned commits.
func WithPersonalRepoRoot(root string) Option {
	return func(s *Service) {
		s.personalRepoRoot = root
	}
}

// WithPersonalRunnerImage pins the checker image for personal suites.
func WithPersonalRunnerImage(image string) Option {
	return func(s *Service) {
		s.personalRunnerImage = image
	}
}

var _ = time.Second
