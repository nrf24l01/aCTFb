// build-worker consumes queued build jobs from the durable queue, resolves
// the build inputs from the payload store, runs isolated builds through the
// builder runner, and seals the output as immutable artifacts. Trust
// boundaries: it owns the Docker socket, never exposes it to build contexts,
// and requires object storage before it will register outputs.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/nrf24l01/actfb/internal/artifact"
	"github.com/nrf24l01/actfb/internal/builder"
	"github.com/nrf24l01/actfb/internal/config"
	"github.com/nrf24l01/actfb/internal/platform/postgres"
	platforms3 "github.com/nrf24l01/actfb/internal/platform/s3"
)

const (
	pollInterval   = 5 * time.Second
	startupTimeout = 30 * time.Second
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx, logger); err != nil {
		logger.Error("build-worker stopped with error", "error", err)
		os.Exit(1)
	}
	logger.Info("build-worker stopped")
}

func run(ctx context.Context, logger *slog.Logger) error {
	cfg, err := config.LoadConfig()
	if err != nil {
		return fmt.Errorf("load config: %w", err)
	}

	startupCtx, cancel := context.WithTimeout(ctx, startupTimeout)
	defer cancel()

	db, err := postgres.NewPostgresClient(startupCtx, &cfg.Datasources.Postgres)
	if err != nil {
		return fmt.Errorf("connect postgres: %w", err)
	}
	defer func() { _ = db.Close() }()

	jobs, err := builder.NewJobService(db)
	if err != nil {
		return fmt.Errorf("initialize job service: %w", err)
	}

	// Artifacts ride the shared S3 datasource; without object storage the
	// worker seals jobs FAILED with ARTIFACT_REGISTER rather than faking
	// success.
	var registrar builder.ArtifactRegistrar
	if endpoint := strings.TrimSpace(os.Getenv("ACTFB_BUILD_WORKER_S3_ENDPOINT")); endpoint != "" {
		s3Client, s3Err := platforms3.New(startupCtx, cfg.Datasources.S3)
		if s3Err != nil {
			return fmt.Errorf("connect object storage: %w", s3Err)
		}
		if err := s3Client.Check(startupCtx); err != nil {
			return fmt.Errorf("check object storage: %w", s3Err)
		}
		artifactService, aErr := artifact.NewService(db, s3Client, artifact.Options{})
		if aErr != nil {
			return fmt.Errorf("initialize artifacts: %w", aErr)
		}
		registrar = artifactService
	} else {
		logger.Warn("no object storage configured (ACTFB_BUILD_WORKER_S3_ENDPOINT empty); build outputs will seal FAILED")
	}

	buildTimeout := 10 * time.Minute
	if raw := os.Getenv("ACTFB_BUILD_WORKER_TIMEOUT"); raw != "" {
		if parsed, parseErr := strconv.Atoi(raw); parseErr == nil && parsed > 0 {
			buildTimeout = time.Duration(parsed) * time.Minute
		}
	}
	ownerName := strings.TrimSpace(os.Getenv("ACTFB_BUILD_WORKER_OWNER"))
	if ownerName == "" {
		hostname, _ := os.Hostname()
		ownerName = "build-worker-" + hostname
	}
	lease := 10 * time.Minute
	if raw := os.Getenv("ACTFB_BUILD_WORKER_LEASE_MINUTES"); raw != "" {
		if parsed, parseErr := strconv.Atoi(raw); parseErr == nil && parsed > 0 {
			lease = time.Duration(parsed) * time.Minute
		}
	}

	runner := builder.NewDockerRunner(builder.RunnerOptions{
		Timeout:  buildTimeout,
		Platform: "linux/amd64",
	})
	worker := builder.NewWorker(jobs, runner, builder.WorkerOptions{
		OwnerName: ownerName,
		Lease:     lease,
		Artifacts: registrar,
	})

	reconcile := time.NewTicker(30 * time.Second)
	defer reconcile.Stop()
	poll := time.NewTicker(pollInterval)
	defer poll.Stop()

	logger.Info("build-worker started",
		"owner", ownerName, "poll", pollInterval, "lease", lease, "timeout", buildTimeout)
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-poll.C:
			if err := worker.ProcessOne(ctx); err != nil {
				logger.Error("process job", "error", err)
			}
		case <-reconcile.C:
			reclaimed, err := jobs.Reclaimable(ctx, 10)
			if err != nil {
				logger.Error("reclaim scan", "error", err)
				continue
			}
			for _, job := range reclaimed {
				logger.Warn("reclaiming expired build lease", "job", job.ID, "inputHash", shortHash(job.InputHash))
				if err := jobs.ReleaseLease(ctx, job.ID); err != nil {
					logger.Error("release lease", "job", job.ID, "error", err)
				}
			}
		}
	}
}

// shortHash prefixes an input hash for safe logs.
func shortHash(hash string) string {
	if len(hash) > 8 {
		return hash[:8]
	}
	return hash
}

var _ = errors.New
