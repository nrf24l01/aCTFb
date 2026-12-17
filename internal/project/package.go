package project

import (
	"fmt"
	"sort"
	"strings"

	"github.com/nrf24l01/actfb/internal/pkgyaml"
)

// Package grammar for the new authoring layer: apiVersion actfb.dev/v1 only.
// Entry points are recognized by root file name; a referenced resource is a
// dependency, never a competing entry point. Native actfb.dev/v1alpha1
// DeploymentTemplate manifests are NOT part of this grammar and stay with
// internal/deployment.

// PackageAPIVersion is the only accepted version of the new grammar.
const PackageAPIVersion = "actfb.dev/v1"

// ShallowYAML is the shared shallow parser (pkgyaml).
// ParseYAMLMap returns the document plus diagnostics.
var ShallowYAML = pkgyaml.ParseYAMLMap

// Diagnostic is the shared finding type.
type Diagnostic = pkgyaml.Diagnostic

// MinimalYAMLValue is the shared shallow node type.
type MinimalYAMLValue = pkgyaml.MinimalYAMLValue

// minimalYAMLValue is the package-local name used by grammar helpers.
type minimalYAMLValue = pkgyaml.MinimalYAMLValue

func parseYAMLMap(text string) (*MinimalYAMLValue, []Diagnostic, error) { return pkgyaml.ParseYAMLMap(text) }

// Root file → kind mapping from the spec.
var rootKinds = map[string]string{
	"task.yaml":        "Task",
	"pentest.yaml":     "Pentest",
	"ad.yaml":          "AttackDefense",
	"manifest.yaml":    "Environment",
	"environment.yaml": "Environment",
	"component.yaml":   "Component",
	"suite.yaml":       "TestSuite",
}

// learningKinds may anchor a package root. environment/component/suite files
// referenced by a learning root are dependencies.
var learningKinds = map[string]bool{
	"Task": true, "Pentest": true, "AttackDefense": true,
}

// Diagnostic is one actionable parser/validation finding.
type PackageRoot struct {
	Kind string `json:"kind"`
	File string `json:"file"`
	Slug string `json:"slug,omitempty"`
	Name string `json:"name,omitempty"`
}

// PackageClassification is the import plan preview: root, per-file labels and
// diagnostics. Learner / Staff / Build labels drive the review dialog.
type PackageClassification struct {
	Root          PackageRoot  `json:"root"`
	LearnerFiles  []string     `json:"learnerFiles"`
	StaffFiles    []string     `json:"staffFiles"`
	BuildFiles    []string     `json:"buildFiles"`
	Diagnostics   []Diagnostic `json:"diagnostics,omitempty"`
	Dependencies  []string     `json:"dependencies,omitempty"`
}

// minimalYAMLValue is the tiny structural reader used for classification.
// Full schema validation happens in the typed compile step (S2-T5); this layer
// only needs apiVersion/kind/metadata and a few reference fields, and must
// reject duplicate keys.
func ClassifyPackage(tree map[string]CommitFile) (*PackageClassification, error) {
	classification := &PackageClassification{}

	// Find root candidates by file name.
	var candidates []string
	for path := range tree {
		base := path
		if i := strings.LastIndex(path, "/"); i >= 0 {
			base = path[i+1:]
		}
		if _, isRoot := rootKinds[base]; isRoot && base == path {
			candidates = append(candidates, path)
		}
	}
	sort.Strings(candidates)

	// Parse every root candidate to know its kind and references.
	type parsedRoot struct {
		file string
		kind string
		doc  *minimalYAMLValue
	}
	var roots []parsedRoot
	for _, file := range candidates {
		doc, diags, err := parseYAMLMap(string(tree[file].Content))
		if err != nil {
			return classification, fmt.Errorf("project: %s: %w", file, err)
		}
		classification.Diagnostics = append(classification.Diagnostics, diags...)
		apiVersion := doc.Str("apiVersion")
		kind := doc.Str("kind")
		if apiVersion != PackageAPIVersion {
			return classification, fmt.Errorf("project: %s: unsupported apiVersion %q (want %s)", file, apiVersion, PackageAPIVersion)
		}
		expected := rootKinds[file]
		if kind != expected {
			return classification, fmt.Errorf("project: %s: kind %q does not match root file (want %q)", file, kind, expected)
		}
		roots = append(roots, parsedRoot{file: file, kind: kind, doc: doc})
	}

	// Choose the entry point: exactly one learning root, or learning root
	// referencing the other roots as dependencies.
	var entry *parsedRoot
	dependencies := map[string]bool{}
	for i := range roots {
		if learningKinds[roots[i].kind] {
			if entry != nil {
				return classification, fmt.Errorf("project: multiple unreferenced learning roots %s and %s; one entry point or an explicit reference is required", entry.file, roots[i].file)
			}
			entry = &roots[i]
		}
	}
	if entry == nil && len(roots) > 0 {
		// Environment-only package (e.g. compose import) is a valid entry.
		entry = &roots[0]
		for _, root := range roots[1:] {
			dependencies[root.file] = true
		}
	}
	if entry == nil {
		// Manifest-free source archive: component entry, no project root.
		labelSourceFiles(tree, classification)
		return classification, nil
	}

	classification.Root = PackageRoot{
		Kind: entry.kind,
		File: entry.file,
		Slug: entry.doc.Child("metadata").Str("slug"),
		Name: entry.doc.Child("metadata").Str("name"),
	}

	// Collect explicit references from the root document: environment,
	// description, attachments, hints, solution, suites, starter, scoring.
	// Learner visibility is narrower than referencing: ONLY attachments[]
	// paths enter the learner projection (spec: "Only listed learner files
	// enter the attachment projection"); description/solution/hints stay
	// staff-side and are tracked for orphan detection.
	references := map[string]bool{}
	learnerAttachments := map[string]bool{}
	collectReferences(entry.doc, references)
	collectAttachmentPaths(entry.doc, learnerAttachments)
	for attachment := range learnerAttachments {
		references[attachment] = true
	}

	// Label every file.
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)

	buildContextRoots := map[string]bool{"instance/": true, "src/": true, "portal/": true, "recipe/": true}
	for _, path := range paths {
		if path == entry.file {
			continue
		}
		base := path
		if i := strings.LastIndex(path, "/"); i >= 0 {
			base = path[i+1:]
		}
		nested := path != base
		if _, isRoot := rootKinds[base]; isRoot {
			// A top-level sibling root is either referenced (dependency) or a
			// conflicting entry point. A nested root file is a dependency when
			// referenced; unreferenced nested manifests are staff files with a
			// diagnostic, never competing entry points.
			if !nested {
				if dependencies[base] || references[base] {
					dependencies[base] = true
					classification.Dependencies = append(classification.Dependencies, path)
					continue
				}
				return classification, fmt.Errorf("project: unreferenced colliding manifest %q next to entry point %q", path, entry.file)
			}
			if references[path] {
				dependencies[path] = true
				classification.Dependencies = append(classification.Dependencies, path)
				// The environment descriptor is staff-only source: learners
				// never see environment manifests.
				classification.StaffFiles = append(classification.StaffFiles, path)
				continue
			}
			classification.Diagnostics = append(classification.Diagnostics, Diagnostic{
				Path: path, Severity: "warning", Code: "UNREFERENCED_NESTED_MANIFEST",
				Message: fmt.Sprintf("nested manifest %q is not referenced by the entry point", path),
				Repair:  "reference it explicitly or remove it from the package",
			})
			classification.StaffFiles = append(classification.StaffFiles, path)
			continue
		}
		switch {
		case learnerAttachments[path]:
			// Only explicitly listed attachment paths are learner-visible.
			classification.LearnerFiles = append(classification.LearnerFiles, path)
		case isBuildInput(path, buildContextRoots):
			classification.BuildFiles = append(classification.BuildFiles, path)
		default:
			classification.StaffFiles = append(classification.StaffFiles, path)
		}
	}
	for dep := range dependencies {
		if !classification.containsDep(dep) {
			classification.Dependencies = append(classification.Dependencies, dep)
		}
	}
	sort.Strings(classification.Dependencies)

	// Validate flag references of the shape <component>.<flag>.
	validateFlagReferences(entry.doc, tree, classification)

	return classification, nil
}

func (c *PackageClassification) containsDep(file string) bool {
	for _, dep := range c.Dependencies {
		if dep == file {
			return true
		}
	}
	return false
}

// collectAttachmentPaths gathers the paths of attachments[] entries — the
// only learner-visible projection.
func collectAttachmentPaths(doc *minimalYAMLValue, out map[string]bool) {
	attachments := doc.Child("attachments")
	if attachments == nil || attachments.SeqItems() == nil {
		return
	}
	for _, item := range attachments.SeqItems() {
		if item == nil || !item.IsMap() {
			continue
		}
		if path := item.Str("path"); path != "" {
			out[path] = true
		}
	}
}

// collectReferences walks the parsed document collecting every scalar value
// that looks like a tree path.
func collectReferences(doc *minimalYAMLValue, references map[string]bool) {
	if doc == nil {
		return
	}
	if doc.IsMap() {
		doc.Range(func(key string, value *MinimalYAMLValue) {
			switch key {
			case "environment", "description", "solution", "starter", "scoring", "path", "file", "dockerfile", "recipe", "report":
				if value != nil && !value.IsMap() && value.SeqItems() == nil && value.Scalar() != "" {
					if looksLikePath(value.Scalar()) {
						references[value.Scalar()] = true
					}
				}
			}
			collectReferences(value, references)
		})
	}
	if doc.SeqItems() != nil {
		for _, item := range doc.SeqItems() {
			collectReferences(item, references)
		}
	}
}

// looksLikePath reports whether a scalar looks like a relative tree path.
func looksLikePath(s string) bool {
	if s == "" || strings.HasPrefix(s, "/") || strings.Contains(s, "://") {
		return false
	}
	if strings.ContainsAny(s, " \t\n") {
		return false
	}
	return strings.Contains(s, ".") || strings.Contains(s, "/")
}

// isBuildInput labels files under build-context roots.
func isBuildInput(path string, roots map[string]bool) bool {
	for prefix := range roots {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	base := path
	if i := strings.LastIndex(path, "/"); i >= 0 {
		base = path[i+1:]
	}
	switch base {
	case "Dockerfile", "docker-compose.yml":
		return true
	}
	return false
}

// validateFlagReferences checks answer.flag / stages[].flag style references
// "component.flag" against declared flags in referenced environments.
func validateFlagReferences(doc *minimalYAMLValue, tree map[string]CommitFile, classification *PackageClassification) {
	flagRefs := map[string]string{} // ref → declaring path
	collectFlagRefs(doc, "", flagRefs)
	if len(flagRefs) == 0 {
		return
	}
	// Gather declared flag names from environment manifests in the tree.
	declared := map[string]bool{}
	for path, file := range tree {
		base := path
		if i := strings.LastIndex(path, "/"); i >= 0 {
			base = path[i+1:]
		}
		if base != "manifest.yaml" && base != "environment.yaml" {
			continue
		}
		envDoc, _, err := parseYAMLMap(string(file.Content))
		if err != nil {
			continue
		}
		collectDeclaredFlags(envDoc, declared)
	}
	for ref, declaringPath := range flagRefs {
		if !declared[ref] {
			classification.Diagnostics = append(classification.Diagnostics, Diagnostic{
				Path: declaringPath, Severity: "error", Code: "DANGLING_FLAG_REF",
				Message: fmt.Sprintf("flag reference %q does not match any declared flag in the environment", ref),
				Repair:  "declare the flag in the referenced environment manifest or fix the reference",
			})
		}
	}
}

// collectFlagRefs walks for answer.source / stages[].flag scalars.
func collectFlagRefs(doc *minimalYAMLValue, path string, out map[string]string) {
	if doc == nil {
		return
	}
	if doc.IsMap() {
		doc.Range(func(key string, value *MinimalYAMLValue) {
			here := path + "." + key
			if (key == "source" || key == "flag") && value != nil && !value.IsMap() && value.SeqItems() == nil {
				scalar := value.Scalar()
				// Flag references are "component.flag" dotted names, never
				// tree paths; anything dotted under these keys is a ref.
				if strings.Contains(scalar, ".") && !strings.Contains(scalar, "/") {
					out[scalar] = strings.TrimPrefix(here, ".")
				}
			}
			collectFlagRefs(value, here, out)
		})
	}
	if doc.SeqItems() != nil {
		for i, item := range doc.SeqItems() {
			collectFlagRefs(item, fmt.Sprintf("%s[%d]", path, i), out)
		}
	}
}

// collectDeclaredFlags gathers "component.flag" names from flags: blocks.
func collectDeclaredFlags(doc *minimalYAMLValue, out map[string]bool) {
	if doc == nil {
		return
	}
	if doc.IsMap() {
		doc.Range(func(key string, value *MinimalYAMLValue) {
			if key == "flags" && value != nil {
				component := ""
				collectFlagNames(value, component, out)
			}
			collectDeclaredFlags(value, out)
		})
	}
	if doc.SeqItems() != nil {
		for _, item := range doc.SeqItems() {
			collectDeclaredFlags(item, out)
		}
	}
}

// collectFlagNames walks components and their flags to build "component.flag".
func collectFlagNames(doc *minimalYAMLValue, component string, out map[string]bool) {
	if doc == nil {
		return
	}
	if doc.IsMap() {
		doc.Range(func(key string, value *MinimalYAMLValue) {
			switch key {
			case "flags":
				if value != nil && value.SeqItems() != nil {
					for _, flag := range value.SeqItems() {
						name := ""
						if flag != nil && flag.IsMap() {
							name = flag.Str("name")
						} else if flag != nil {
							name = flag.Scalar()
						}
						if name != "" {
							if component != "" {
								out[component+"."+name] = true
							}
							out[name] = true
						}
					}
				}
			}
			collectFlagNames(value, component, out)
		})
		// A component-level map key that itself has flags becomes the prefix.
		if component == "" {
			doc.Range(func(key string, value *MinimalYAMLValue) {
				if value != nil && value.IsMap() && value.Child("flags") != nil {
					collectFlagNames(value, key, out)
				}
			})
		}
	}
	if doc.SeqItems() != nil {
		for _, item := range doc.SeqItems() {
			collectFlagNames(item, component, out)
		}
	}
}

// labelSourceFiles labels a manifest-free source archive: everything is a
// build input for the caller's chosen component.
func labelSourceFiles(tree map[string]CommitFile, classification *PackageClassification) {
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	for _, path := range paths {
		base := path
		if i := strings.LastIndex(path, "/"); i >= 0 {
			base = path[i+1:]
		}
		if base == "Dockerfile" || strings.HasSuffix(base, ".go") || strings.HasSuffix(base, ".py") ||
			strings.HasSuffix(base, ".js") || strings.HasSuffix(base, ".c") || strings.HasSuffix(base, ".sh") {
			classification.BuildFiles = append(classification.BuildFiles, path)
		} else {
			classification.StaffFiles = append(classification.StaffFiles, path)
		}
	}
}
