package project

import (
	"fmt"
	"sort"
	"strings"
)

// Package grammar for the new authoring layer: apiVersion actfb.dev/v1 only.
// Entry points are recognized by root file name; a referenced resource is a
// dependency, never a competing entry point. Native actfb.dev/v1alpha1
// DeploymentTemplate manifests are NOT part of this grammar and stay with
// internal/deployment.

// PackageAPIVersion is the only accepted version of the new grammar.
const PackageAPIVersion = "actfb.dev/v1"

// MinimallyExportedYAML exposes the shallow parser for packages built above
// this grammar (pkgcompose). ParseYAMLMap returns the document plus
// diagnostics; malformed input returns an error.
func ParseYAMLMap(text string) (*MinimalYAMLValue, []Diagnostic, error) {
	return parseYAMLMap(text)
}

// MinimalYAMLValue is the exported shallow YAML node.
type MinimalYAMLValue = minimalYAMLValue

// Str returns the scalar of a named key ("" when absent or non-scalar).
func (v *minimalYAMLValue) Str(key string) string { return v.str(key) }

// Child returns the named sub-node (nil when absent).
func (v *minimalYAMLValue) Child(key string) *minimalYAMLValue { return v.child(key) }

// MapKeys returns the keys of a mapping node in insertion order.
func (v *minimalYAMLValue) MapKeys() []string {
	if v == nil || v._map == nil {
		return nil
	}
	keys := make([]string, 0, len(v._map))
	for key := range v._map {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// SeqItems returns the items of a sequence node.
func (v *minimalYAMLValue) SeqItems() []*minimalYAMLValue {
	if v == nil || v._seq == nil {
		return nil
	}
	return v._seq
}

// IsMap reports whether the node is a mapping.
func (v *minimalYAMLValue) IsMap() bool { return v != nil && v._map != nil }

// IsSeq reports whether the node is a sequence.
func (v *minimalYAMLValue) IsSeq() bool { return v != nil && v._seq != nil }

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
type Diagnostic struct {
	Path     string `json:"path"`
	Line     int    `json:"line,omitempty"`
	Column   int    `json:"column,omitempty"`
	Severity string `json:"severity"`
	Code     string `json:"code"`
	Message  string `json:"message"`
	Repair   string `json:"repair,omitempty"`
}

// PackageRoot identifies the detected entry point.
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
type minimalYAMLValue struct {
	scalar string
	_map   map[string]*minimalYAMLValue
	_seq   []*minimalYAMLValue
}

// parseYAML parses the shallow subset of YAML this package needs: nested
// block maps, block sequences ("- " items), inline {k: v} flow maps, [ … ]
// sequences and scalars. It deliberately rejects duplicate keys with a
// diagnostic and returns the root document plus diagnostics.
func parseYAMLMap(text string) (*minimalYAMLValue, []Diagnostic, error) {
	var diags []Diagnostic
	root := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}

	// frame tracks one open block context: a map, plus the ordered key list
	// so a following "- " sequence attaches to the last assigned key.
	type frame struct {
		indent  int
		node    *minimalYAMLValue
		keys    []string
		seqItem *minimalYAMLValue // non-nil while filling a "- {…}" item
	}
	stack := []frame{{indent: -1, node: root}}

	// assignKey writes key → value into the frame's map with duplicate
	// detection and remembers insertion order.
	assignKey := func(f *frame, key, rest string, lineNo int) error {
		if _, dup := f.node._map[key]; dup {
			diags = append(diags, Diagnostic{
				Path: key, Line: lineNo, Severity: "error",
				Code: "DUPLICATE_KEY", Message: fmt.Sprintf("duplicate key %q", key),
				Repair: "remove one of the duplicate key entries",
			})
			return fmt.Errorf("project: duplicate key %q at line %d", key, lineNo)
		}
		if rest == "" {
			child := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
			f.node._map[key] = child
			f.keys = append(f.keys, key)
			return nil
		}
		f.node._map[key] = parseFlowValue(rest)
		f.keys = append(f.keys, key)
		return nil
	}

	// pushMap opens a nested block map as the value of key on frame f.
	pushMap := func(f *frame, key string, indent int) {
		child := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
		f.node._map[key] = child
		f.keys = append(f.keys, key)
		stack = append(stack, frame{indent: indent, node: child})
	}

	for i, raw := range strings.Split(text, "\n") {
		lineNo := i + 1
		line := strings.TrimRight(raw, "\r")
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "---") {
			continue
		}
		indent := len(line) - len(strings.TrimLeft(line, " "))

		// Pop frames until the current indent sits inside the innermost frame
		// with a smaller indent.
		for len(stack) > 1 && indent <= stack[len(stack)-1].indent {
			stack = stack[:len(stack)-1]
		}
		top := &stack[len(stack)-1]

		// Block sequence item. Two valid positions:
		// (a) under a fresh block opened by "key:" (dash indent > key indent):
		//     the empty child map becomes the sequence in place;
		// (b) at the same indent as the key (dash indent == key indent): the
		//     pop loop above already revealed the owner frame and the item
		//     attaches under the last assigned key.
		if trimmed == "-" || strings.HasPrefix(trimmed, "- ") {
			itemText := strings.TrimSpace(strings.TrimPrefix(trimmed, "-"))
			var seqNode *minimalYAMLValue
			if len(top.keys) == 0 && top.seqItem == nil && top.node._map != nil {
				// Case (a): convert the fresh empty block in place.
				if len(top.node._map) != 0 {
					return nil, diags, fmt.Errorf("project: sequence without a parent key at line %d", lineNo)
				}
				top.node._map = nil
				top.node._seq = []*minimalYAMLValue{}
				seqNode = top.node
			} else if top.node._seq != nil {
				// Case (a-continue): the open block was already converted to a
				// sequence by an earlier item at this position.
				seqNode = top.node
			} else if top.seqItem == nil {
				// Case (b): attach under the last assigned key.
				seqKey := top.keys[len(top.keys)-1]
				existing := top.node._map[seqKey]
				if existing != nil && existing._seq != nil {
					seqNode = existing
				} else {
					seqNode = &minimalYAMLValue{_seq: []*minimalYAMLValue{}}
					top.node._map[seqKey] = seqNode
				}
			} else {
				return nil, diags, fmt.Errorf("project: nested sequence inside sequence item at line %d", lineNo)
			}
			if itemText == "" {
				item := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
				seqNode._seq = append(seqNode._seq, item)
				stack = append(stack, frame{indent: indent, node: item, seqItem: item})
			} else if item := parseSequenceItem(itemText); item._map != nil {
				seqNode._seq = append(seqNode._seq, item)
				stack = append(stack, frame{indent: indent, node: item, seqItem: item})
			} else if item := parseFlowValue(itemText); item._map != nil {
				seqNode._seq = append(seqNode._seq, item)
				stack = append(stack, frame{indent: indent, node: item, seqItem: item})
			} else {
				seqNode._seq = append(seqNode._seq, item)
			}
			continue
		}

		key, rest, found := strings.Cut(trimmed, ":")
		if !found {
			return nil, diags, fmt.Errorf("project: expected key: value at line %d", lineNo)
		}
		key = strings.TrimSpace(key)
		rest = strings.TrimSpace(rest)

		// Inside an open sequence item: keys continue that item's map.
		if top.seqItem != nil && indent > top.indent {
			if rest == "" {
				// Nested block under a sequence item key.
				child := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
				top.node._map[key] = child
				top.keys = append(top.keys, key)
				stack = append(stack, frame{indent: indent, node: child})
			} else {
				if err := assignKey(top, key, rest, lineNo); err != nil {
					return nil, diags, err
				}
			}
			continue
		}

		if rest == "" {
			pushMap(top, key, indent)
		} else {
			if err := assignKey(top, key, rest, lineNo); err != nil {
				return nil, diags, err
			}
		}
	}
	return root, diags, nil
}

// parseSequenceItem parses a plain "key: value" dash item as a one-key map.
// Flow collections and bare scalars are left to parseFlowValue.
func parseSequenceItem(text string) *minimalYAMLValue {
	trimmed := strings.TrimSpace(text)
	if strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[") {
		return &minimalYAMLValue{scalar: trimmed}
	}
	if key, rest, found := strings.Cut(trimmed, ":"); found {
		node := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
		node._map[strings.TrimSpace(key)] = parseFlowValue(rest)
		return node
	}
	return &minimalYAMLValue{scalar: trimmed}
}

// parseFlowValue parses a scalar, inline {…} map or [ … ] sequence.
func parseFlowValue(text string) *minimalYAMLValue {
	text = strings.TrimSpace(text)
	if strings.HasPrefix(text, "{") && strings.HasSuffix(text, "}") {
		node := &minimalYAMLValue{_map: map[string]*minimalYAMLValue{}}
		inner := strings.TrimSpace(text[1 : len(text)-1])
		if inner == "" {
			return node
		}
		for _, part := range splitFlow(inner) {
			key, rest, found := strings.Cut(part, ":")
			if !found {
				continue
			}
			node._map[strings.TrimSpace(key)] = parseFlowValue(rest)
		}
		return node
	}
	if strings.HasPrefix(text, "[") && strings.HasSuffix(text, "]") {
		node := &minimalYAMLValue{_seq: nil}
		inner := strings.TrimSpace(text[1 : len(text)-1])
		if inner == "" {
			return node
		}
		for _, part := range splitFlow(inner) {
			node._seq = append(node._seq, parseFlowValue(part))
		}
		return node
	}
	text = strings.Trim(text, `"'`)
	return &minimalYAMLValue{scalar: text}
}

// splitFlow splits inline flow content on top-level commas.
func splitFlow(text string) []string {
	var parts []string
	depth := 0
	current := strings.Builder{}
	for _, r := range text {
		switch r {
		case '{', '[':
			depth++
		case '}', ']':
			depth--
		case ',':
			if depth == 0 {
				parts = append(parts, strings.TrimSpace(current.String()))
				current.Reset()
				continue
			}
		}
		current.WriteRune(r)
	}
	if strings.TrimSpace(current.String()) != "" {
		parts = append(parts, strings.TrimSpace(current.String()))
	}
	return parts
}

func (v *minimalYAMLValue) str(key string) string {
	if v == nil || v._map == nil {
		return ""
	}
	if child, ok := v._map[key]; ok && child != nil {
		return child.scalar
	}
	return ""
}

func (v *minimalYAMLValue) child(key string) *minimalYAMLValue {
	if v == nil || v._map == nil {
		return nil
	}
	return v._map[key]
}

// ClassifyPackage detects the entry point and labels every file as
// Learner / Staff / Build. Unknown files are staff-only. Multiple unreferenced
// learning roots are an actionable error.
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
		apiVersion := doc.str("apiVersion")
		kind := doc.str("kind")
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
		Slug: entry.doc.child("metadata").str("slug"),
		Name: entry.doc.child("metadata").str("name"),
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
	attachments := doc.child("attachments")
	if attachments == nil || attachments._seq == nil {
		return
	}
	for _, item := range attachments._seq {
		if item == nil || item._map == nil {
			continue
		}
		if path := item.str("path"); path != "" {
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
	if doc._map != nil {
		for key, value := range doc._map {
			switch key {
			case "environment", "description", "solution", "starter", "scoring", "path", "file", "dockerfile", "recipe", "report":
				if value != nil && value._map == nil && value._seq == nil && value.scalar != "" {
					if looksLikePath(value.scalar) {
						references[value.scalar] = true
					}
				}
			}
			collectReferences(value, references)
		}
	}
	if doc._seq != nil {
		for _, item := range doc._seq {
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
	if doc._map != nil {
		for key, value := range doc._map {
			here := path + "." + key
			if (key == "source" || key == "flag") && value != nil && value._map == nil && value._seq == nil {
				scalar := value.scalar
				// Flag references are "component.flag" dotted names, never
				// tree paths; anything dotted under these keys is a ref.
				if strings.Contains(scalar, ".") && !strings.Contains(scalar, "/") {
					out[scalar] = strings.TrimPrefix(here, ".")
				}
			}
			collectFlagRefs(value, here, out)
		}
	}
	if doc._seq != nil {
		for i, item := range doc._seq {
			collectFlagRefs(item, fmt.Sprintf("%s[%d]", path, i), out)
		}
	}
}

// collectDeclaredFlags gathers "component.flag" names from flags: blocks.
func collectDeclaredFlags(doc *minimalYAMLValue, out map[string]bool) {
	if doc == nil {
		return
	}
	if doc._map != nil {
		for key, value := range doc._map {
			if key == "flags" && value != nil {
				component := ""
				collectFlagNames(value, component, out)
			}
			collectDeclaredFlags(value, out)
		}
	}
	if doc._seq != nil {
		for _, item := range doc._seq {
			collectDeclaredFlags(item, out)
		}
	}
}

// collectFlagNames walks components and their flags to build "component.flag".
func collectFlagNames(doc *minimalYAMLValue, component string, out map[string]bool) {
	if doc == nil {
		return
	}
	if doc._map != nil {
		for key, value := range doc._map {
			switch key {
			case "flags":
				if value != nil && value._seq != nil {
					for _, flag := range value._seq {
						name := ""
						if flag != nil && flag._map != nil {
							name = flag.str("name")
						} else if flag != nil {
							name = flag.scalar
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
		}
		// A component-level map key that itself has flags becomes the prefix.
		if component == "" {
			for key, value := range doc._map {
				if value != nil && value._map != nil {
					if _, hasFlags := value._map["flags"]; hasFlags {
						collectFlagNames(value, key, out)
					}
				}
			}
		}
	}
	if doc._seq != nil {
		for _, item := range doc._seq {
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
