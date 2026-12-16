package project

import (
	"fmt"
	"regexp"
	"strings"
)

// Legacy import: recognize the original environment-only task.tar format and
// produce a reviewable transformation plan. Parsing never executes uploaded
// scripts, never interprets Go templates and never contacts Docker; it reads
// declarative YAML/Compose text only.

// LegacyEndpoint is a converted endpoint: publication moved to core.
type LegacyEndpoint struct {
	Name       string `json:"name"`
	Protocol   string `json:"protocol"`
	TargetPort int    `json:"targetPort"`
	HostPort   int    `json:"hostPort"`
}

// LegacyFlag is a converted flag input.
type LegacyFlag struct {
	Name   string `json:"name"`
	Source string `json:"source"`
}

// LegacyWarning is one actionable review finding.
type LegacyWarning struct {
	Code     string `json:"code"`
	Path     string `json:"path,omitempty"`
	Message  string `json:"message"`
	Severity string `json:"severity"`
}

// LegacyEnvironment is the produced draft environment description.
type LegacyEnvironment struct {
	Kind       string           `json:"kind"`
	Components []LegacyComponent `json:"components"`
	Endpoints  []LegacyEndpoint `json:"endpoints"`
}

// LegacyComponent is one converted component node.
type LegacyComponent struct {
	Key          string         `json:"key"`
	Runtime      string         `json:"runtime"`
	BuildDockerfile string      `json:"buildDockerfile,omitempty"`
	ContextExcludes []string    `json:"contextExcludes,omitempty"`
}

// LegacyPlan is the reviewable transformation output.
type LegacyPlan struct {
	Recognized         bool              `json:"recognized"`
	Environment        LegacyEnvironment `json:"environment"`
	Flags              []LegacyFlag      `json:"flags"`
	Warnings           []LegacyWarning   `json:"warnings"`
	PrepareScriptInert bool              `json:"prepareScriptInert"`
	ExcludedFromContext []string         `json:"excludedFromContext"`
}

// placeholderPattern detects Go template placeholders such as {{ .ssh_port }}.
var placeholderPattern = regexp.MustCompile(`\{\{\s*\.[A-Za-z0-9_.]+\s*\}\}`)

// simplePortPattern extracts an unquoted numeric port.
var simplePortPattern = regexp.MustCompile(`^\d+$`)

// PlanLegacyImport inspects a normalized tree for the legacy
// `instance: container` environment-only format documented in the spec:
// manifest.yaml with instance/connection/ports plus docker-compose.yml,
// Dockerfile, prepare.sh, setup.sh and src/. It returns a reviewable plan and
// never executes anything in the tree.
func PlanLegacyImport(tree map[string]CommitFile) (*LegacyPlan, error) {
	plan := &LegacyPlan{
		Environment: LegacyEnvironment{Kind: "Environment"},
	}

	manifest, ok := tree["manifest.yaml"]
	if !ok {
		return plan, nil
	}
	manifestText := string(manifest.Content)
	if !strings.Contains(manifestText, "instance:") {
		return plan, nil
	}

	compose, ok := tree["docker-compose.yml"]
	if !ok {
		plan.Warnings = append(plan.Warnings, LegacyWarning{
			Code: "MISSING_COMPOSE", Path: "manifest.yaml",
			Message:  "legacy manifest found but docker-compose.yml is missing; the environment cannot be converted",
			Severity: "error",
		})
		return plan, nil
	}
	composeText := string(compose.Content)

	plan.Recognized = true

	// Convert the known port mapping to a named SSH/TCP endpoint on the
	// challenge service. The legacy compose declares "{{ .ssh_port }}:22"
	// (host placeholder : container 22); publication moves to core leases.
	targetPort, serviceName, ok := legacySSHTarget(composeText)
	if ok {
		plan.Environment.Endpoints = append(plan.Environment.Endpoints, LegacyEndpoint{
			Name:       "ssh",
			Protocol:   "ssh",
			TargetPort: targetPort,
			HostPort:   0, // publication moves to core; no host port in the plan
		})
		plan.Environment.Components = append(plan.Environment.Components, LegacyComponent{
			Key:     serviceName,
			Runtime: "container",
			BuildDockerfile: pickDockerfile(tree),
			// docs and unrelated files never enter the build context after review.
			ContextExcludes: contextExcludes(tree),
		})
	} else {
		plan.Warnings = append(plan.Warnings, LegacyWarning{
			Code: "AMBIGUOUS_PORT_MAPPING", Path: "docker-compose.yml",
			Message:  "compose port mapping does not match the documented '<host>:22' form; resolve the mapping manually",
			Severity: "error",
		})
	}

	// FLAG environment: convert to a subject flag input. The legacy compose
	// uses "${FLAG:-}" with a fallback value documented in the spec.
	if legacyHasFlagEnv(composeText) {
		plan.Flags = append(plan.Flags, LegacyFlag{Name: "FLAG", Source: "subject"})
		plan.Warnings = append(plan.Warnings, LegacyWarning{
			Code: "FALLBACK_FLAG", Path: "docker-compose.yml",
			Message:  "compose declares a FLAG with an empty fallback; require a production decision and never display generated credentials without verified guest support",
			Severity: "warning",
		})
	}

	// Fixed credentials in the manifest connection block.
	if legacyHasFixedCredentials(manifestText) {
		plan.Warnings = append(plan.Warnings, LegacyWarning{
			Code: "FIXED_CREDENTIALS", Path: "manifest.yaml",
			Message:  "the manifest declares fixed connection credentials; flag for a production decision",
			Severity: "warning",
		})
	}

	// prepare.sh stays in the tree but is inert: the converted build copies
	// only what the Dockerfile requests and the platform never runs prepare
	// scripts from uploads.
	if _, has := tree["prepare.sh"]; has {
		plan.PrepareScriptInert = true
		plan.ExcludedFromContext = append(plan.ExcludedFromContext, "prepare.sh")
	}

	// Exclusions beyond scripts are recorded for the review dialog.
	for _, excluded := range contextExcludes(tree) {
		if excluded == "prepare.sh" {
			continue
		}
		plan.ExcludedFromContext = append(plan.ExcludedFromContext, excluded)
	}

	return plan, nil
}

// legacySSHTarget finds the documented challenge service port mapping
// "<host>:22" and returns (22, service). Go placeholders in the host part are
// accepted and never interpreted; any other target port is not recognized.
func legacySSHTarget(composeText string) (int, string, bool) {
	lines := strings.Split(composeText, "\n")
	service := ""
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasSuffix(trimmed, ":") && !strings.Contains(trimmed, " ") {
			service = strings.TrimSuffix(trimmed, ":")
			continue
		}
		if strings.Contains(trimmed, "ports:") {
			continue
		}
		if match := portMappingPattern.FindStringSubmatch(trimmed); match != nil {
			host, target := match[1], match[2]
			if target == "22" && service != "" {
				// Host placeholder or numeric is fine; publication moves to core.
				if placeholderPattern.MatchString(host) || simplePortPattern.MatchString(host) || host == "" {
					return 22, service, true
				}
			}
		}
	}
	return 0, "", false
}

// portMappingPattern matches '    - "<host>:<target>"' compose lines.
var portMappingPattern = regexp.MustCompile(`- "?([^:"]+):(\d+)"?$`)

// legacyHasFlagEnv reports a FLAG environment entry.
func legacyHasFlagEnv(composeText string) bool {
	for _, line := range strings.Split(composeText, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "FLAG") || strings.HasPrefix(trimmed, "- FLAG") {
			return true
		}
		if strings.Contains(trimmed, "${FLAG") {
			return true
		}
	}
	return false
}

// legacyHasFixedCredentials detects the documented username/password block.
func legacyHasFixedCredentials(manifestText string) bool {
	hasUser := strings.Contains(manifestText, "username:")
	hasPass := strings.Contains(manifestText, "password:")
	return hasUser && hasPass
}

// pickDockerfile selects the Dockerfile path for the component build.
func pickDockerfile(tree map[string]CommitFile) string {
	if _, ok := tree["Dockerfile"]; ok {
		return "Dockerfile"
	}
	return ""
}

// contextExcludes lists non-build files excluded from the component build
// context after review: docs trees, the legacy manifest, git internals.
func contextExcludes(tree map[string]CommitFile) []string {
	excludes := []string{}
	seen := map[string]bool{}
	for path := range tree {
		candidate := ""
		switch {
		case strings.HasPrefix(path, "docs/"):
			candidate = "docs"
		case path == "manifest.yaml":
			candidate = "manifest.yaml"
		case path == "docker-compose.yml":
			candidate = "docker-compose.yml"
		case strings.HasPrefix(path, "prepare"):
			candidate = "prepare.sh"
		}
		if candidate != "" && !seen[candidate] {
			seen[candidate] = true
			excludes = append(excludes, candidate)
		}
	}
	return excludes
}

var _ = fmt.Sprintf // reserved for diagnostics expansion
