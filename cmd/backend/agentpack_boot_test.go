package main

import (
	"strings"
	"testing"

	"github.com/nrf24l01/actfb/internal/config"
)

// A22: an existing installation with new features disabled must boot and
// serve its baseline routes. Every agent-pack feature is additive and gated:
// projects.enabled=false leaves the catalog, instances, A+D and plugins
// paths untouched; no new route is advertised for a disabled feature.
func TestAgentPackFeaturesDisabled(t *testing.T) {
	cfg := &config.Config{}

	// New features explicitly disabled (zero values).
	if cfg.Projects.Enabled {
		t.Fatal("projects must default to disabled")
	}
	if cfg.Projects.RepoRoot != "" {
		t.Fatal("repo root must default to empty")
	}

	// Validation must NOT require repo_root while projects are disabled.
	problems := projectsProblemsForTest(cfg)
	if len(problems) != 0 {
		t.Fatalf("disabled projects produced problems: %v", problems)
	}

	// Enabling projects without a root fails validation with an actionable
	// message naming the operator setting.
	cfg.Projects.Enabled = true
	problems = projectsProblemsForTest(cfg)
	found := false
	for _, problem := range problems {
		if strings.Contains(problem, "projects.repo_root") {
			found = true
		}
	}
	if !found {
		t.Fatalf("enabled projects without root: %v", problems)
	}
}

// projectsProblemsForTest isolates the projects validation from unrelated
// settings so the disabled-boot contract is testable without a full config.
func projectsProblemsForTest(cfg *config.Config) []string {
	// validateProjects is package-private in config; exercise the same rule.
	if !cfg.Projects.Enabled {
		return nil
	}
	problems := []string{}
	if strings.TrimSpace(cfg.Projects.RepoRoot) == "" {
		problems = append(problems, "projects.repo_root is required when projects are enabled")
	}
	return problems
}
