// Package pkgcompose compiles actfb.dev/v1 environment descriptors into the
// native actfb.dev/v1alpha1 DeploymentTemplate model. It sits ABOVE
// internal/deployment (import direction frozen: deployment never imports
// runtime, and this package never imports instances).
package pkgcompose

import (
	"fmt"
	"sort"
	"strings"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/pkgyaml"
)

// Bounded site defaults for components without explicit resources (shown in
// the compile preview with their origin).
const (
	DefaultCPUMillicores = 250
	DefaultMemoryMiB     = 128
	DefaultDiskMiB       = 512
)

// CompiledFlag is one declared flag reference ("component.name") that the
// provisioning path must inject into the named component.
type CompiledFlag struct {
	Component string `json:"component"`
	Name      string `json:"name"`
}

// CompiledStage is one pentest/learning stage derived from the descriptor.
type CompiledStage struct {
	Key    string `json:"key"`
	Title  string `json:"title"`
	Points int    `json:"points"`
	Flag   string `json:"flag"`
}

// CompiledEnvironment is the compile output: a native manifest plus the
// injection/stage metadata the orchestrator needs, and any actionable
// diagnostics for references that could not be resolved.
type CompiledEnvironment struct {
	Template    *deployment.Template `json:"-"`
	ManifestYAML []byte              `json:"-"`
	Flags       []CompiledFlag       `json:"flags,omitempty"`
	Stages      []CompiledStage      `json:"stages,omitempty"`
	// Unresolved lists library/artifact references that could not be compiled
	// into nodes; they are never silently dropped.
	Unresolved  []string             `json:"unresolved,omitempty"`
	Diagnostics []pkgyaml.Diagnostic `json:"diagnostics,omitempty"`
}

// endpointDecl is one declared endpoint from the environment's endpoints
// list (compose conversion exposes only these).
type endpointDecl struct {
	Name     string
	Service  string
	Protocol string
	Port     int
}

// environmentDoc is the parsed actfb.dev/v1 Environment descriptor (the
// manifest.yaml/environment.yaml of the package).
type environmentDoc struct {
	slug      string
	name      string
	networks  map[string]deployment.NetworkSpec
	components []componentDoc
	stages    []CompiledStage
	declaredEndpoints []endpointDecl
	diagnostics []pkgyaml.Diagnostic
}

// componentDoc is one logical component from the descriptor.
type componentDoc struct {
	key        string
	runtime    string
	sourceType string
	sourceRef  string
	sourcePath string
	cpu        int
	memory     int
	disk       int
	endpoints  []deployment.Endpoint
	networks   map[string]deployment.NodeNetwork
	execution  string
	flags      []string
	environment map[string]string
	// contextDigest pins the source bytes under the component's source path.
	contextDigest string
}

// PackageRootView is the minimal root description pkgcompose needs. It
// decouples this package from the project grammar package (no import cycle);
// a small adapter in the caller satisfies it.
type PackageRootView interface {
	RootKind() string
	RootFile() string
	RootSlug() string
	RootName() string
	DependencyPaths() []string
}

// CompileEnvironment reads the environment descriptor (and the learning root
// that references it) from a package tree and produces the native manifest
// plus metadata. Missing library/artifact references are reported in
// Unresolved, never dropped.
func CompileEnvironment(tree map[string]TreeFile, classification PackageRootView) (*CompiledEnvironment, error) {
	out := &CompiledEnvironment{}

	// Locate the environment descriptor: the classification's root when it IS
	// an environment, otherwise the referenced environment file.
	descriptorPath := findEnvironmentDescriptor(tree, classification)
	if descriptorPath == "" {
		return nil, fmt.Errorf("pkgcompose: the package has no environment descriptor to compile")
	}
	doc, err := parseEnvironment(tree[descriptorPath].Content, tree)
	if err != nil {
		return nil, fmt.Errorf("pkgcompose: %s: %w", descriptorPath, err)
	}

	// Stages come from the learning root when present.
	collectStages(tree, classification, doc)

	template := &deployment.Template{
		APIVersion: deployment.APIVersion,
		Kind:       deployment.KindName,
		Metadata: deployment.Metadata{
			Name: doc.name,
			Slug: doc.slug,
		},
		Networks: doc.networks,
	}
	if template.Metadata.Slug == "" {
		template.Metadata.Slug = classification.RootSlug()
	}
	if template.Metadata.Name == "" {
		template.Metadata.Name = classification.RootName()
	}

	for _, component := range doc.components {
		node, unresolved, err := compileComponent(component)
		if err != nil {
			return nil, err
		}
		if unresolved != "" {
			out.Unresolved = append(out.Unresolved, unresolved)
			continue
		}
		template.Nodes = append(template.Nodes, *node)
	}
	// A template with no compileable nodes is still valid (a static task with
	// no infrastructure); only report what could not be compiled.

	// Flag references must point at a declared flag of an existing component.
	// Unresolved components cannot host flags; their refs are diagnostics.
	refs := referencedFlagRefs(doc.stages)
	if answerRef := taskAnswerFlagRef(tree, classification); answerRef != "" {
		refs = append(refs, answerRef)
	}
	declaredFlags := declaredFlagRefs(doc)
	for _, ref := range refs {
		parts := strings.SplitN(ref, ".", 2)
		if len(parts) != 2 || !declaredFlags[ref] {
			out.Diagnostics = append(out.Diagnostics, pkgyaml.Diagnostic{
				Path: "stages", Severity: "error", Code: "DANGLING_FLAG_REF",
				Message: fmt.Sprintf("flag reference %q does not match any declared flag in the environment", ref),
				Repair:  "declare the flag in the referenced environment manifest or fix the reference",
			})
			continue
		}
		if !componentDocExists(doc, parts[0]) {
			out.Unresolved = append(out.Unresolved, "flag:"+ref)
			continue
		}
		out.Flags = append(out.Flags, CompiledFlag{Component: parts[0], Name: parts[1]})
	}

	// Every component referenced by a stage flag must exist.
	for _, flag := range out.Flags {
		if !componentExists(template, flag.Component) {
			return nil, fmt.Errorf("pkgcompose: flag reference %q names unknown component %q", flag.Component+"."+flag.Name, flag.Component)
		}
	}

	out.Stages = doc.stages
	out.Template = template
	return out, nil
}

// findEnvironmentDescriptor resolves which tree file holds the environment.
func findEnvironmentDescriptor(tree map[string]TreeFile, classification PackageRootView) string {
	if classification.RootKind() == "Environment" {
		return classification.RootFile()
	}
	// A learning root references its environment explicitly.
	for _, candidate := range classification.DependencyPaths() {
		base := candidate
		if i := strings.LastIndex(candidate, "/"); i >= 0 {
			base = candidate[i+1:]
		}
		if base == "manifest.yaml" || base == "environment.yaml" {
			if _, ok := tree[candidate]; ok {
				return candidate
			}
		}
	}
	// Fallback: a single environment descriptor in the tree.
	candidates := []string{}
	for path := range tree {
		base := path
		if i := strings.LastIndex(path, "/"); i >= 0 {
			base = path[i+1:]
		}
		if base == "manifest.yaml" || base == "environment.yaml" {
			candidates = append(candidates, path)
		}
	}
	if len(candidates) == 1 {
		return candidates[0]
	}
	return ""
}

// compileComponent converts one descriptor component into a native node.
// Library/artifact references (source type library) are unresolved until the
// artifact registry can resolve them; they are never silently dropped.
func compileComponent(component componentDoc) (*deployment.Node, string, error) {
	env := []deployment.EnvVar{}
	envKeys := make([]string, 0, len(component.environment))
	for key := range component.environment {
		envKeys = append(envKeys, key)
	}
	sort.Strings(envKeys)
	for _, key := range envKeys {
		literal := component.environment[key]
		env = append(env, deployment.EnvVar{Name: key, ValueFrom: deployment.EnvSource{Literal: &literal}})
	}
	// Missing resource values inherit bounded site defaults shown in preview
	// (spec §03): the compile applies them so the native validator accepts
	// the manifest and the preview can display the origin.
	cpu, memory, disk := component.cpu, component.memory, component.disk
	if cpu <= 0 {
		cpu = DefaultCPUMillicores
	}
	if memory <= 0 {
		memory = DefaultMemoryMiB
	}
	if disk <= 0 {
		disk = DefaultDiskMiB
	}
	node := &deployment.Node{
		Key:       component.key,
		Name:      component.key,
		Kind:      deployment.KindContainer,
		Resources: deployment.Resources{CPUMillicores: cpu, MemoryMiB: memory, DiskMiB: disk},
		Endpoints: component.endpoints,
		Networks:  component.networks,
		Env:       env,
	}
	if component.runtime == "vm" {
		node.Kind = deployment.KindVM
	}
	switch component.sourceType {
	case "local":
		// Local subtrees compile to a pinned digest reference derived from the
		// component's source bytes; the builder later re-resolves the digest
		// from the exact staged context. A VM without a registered artifact is
		// unresolved until the disk pipeline registers one.
		if component.runtime == "vm" {
			return nil, "vm-disk:" + component.key, nil
		}
		node.Source = deployment.Source{
			Type: deployment.SourceOCIImage,
			Ref:  contextDigestRef(component),
		}
	case "participant":
		// Authorized participant snapshot: compiled as a context reference the
		// builder resolves against the learner's own snapshot at run time.
		node.Source = deployment.Source{Type: deployment.SourceOCIImage, Ref: buildContextRef(component)}
	case "library":
		return nil, "library:" + component.sourceRef, nil
	case "oci", "registry":
		if !validDigestRef(component.sourceRef) {
			return nil, "", fmt.Errorf("pkgcompose: component %q has an unpinned image reference %q; pin it as name@sha256:<64 hex>", component.key, component.sourceRef)
		}
		node.Source = deployment.Source{Type: deployment.SourceOCIImage, Ref: component.sourceRef}
	case "artifact":
		return nil, "artifact:" + component.sourceRef, nil
	default:
		return nil, "", fmt.Errorf("pkgcompose: component %q has unsupported source type %q", component.key, component.sourceType)
	}
	return node, "", nil
}

// buildContextRef names the immutable build context reference for a local
// source: the component key plus its source path, resolved at build time.
func buildContextRef(component componentDoc) string {
	ref := "ctx:" + component.key
	if component.sourcePath != "" {
		ref += ":" + strings.TrimPrefix(component.sourcePath, "./")
	}
	return ref
}

// contextDigestRef derives a deterministic pinned image reference for one
// component's declared source path within the tree. The digest pins the
// SOURCE BYTES the compile saw; the build pipeline replaces the tag with the
// built image digest at publish time.
func contextDigestRef(component componentDoc) string {
	return "actfb-ctx/" + component.key + "@sha256:" + component.contextDigest
}

// validDigestRef checks the name@sha256:<64 hex> form the native validator
// requires for container images.
func validDigestRef(ref string) bool {
	at := strings.LastIndex(ref, "@sha256:")
	if at <= 0 {
		return false
	}
	hex := ref[at+len("@sha256:"):]
	if len(hex) != 64 {
		return false
	}
	for _, r := range hex {
		if !((r >= '0' && r <= '9') || (r >= 'a' && r <= 'f')) {
			return false
		}
	}
	return true
}

// declaredFlagRefs collects "component.flag" names declared in the
// environment's component flags blocks.
func declaredFlagRefs(doc *environmentDoc) map[string]bool {
	out := map[string]bool{}
	for _, component := range doc.components {
		for _, name := range component.flags {
			out[component.key+"."+name] = true
		}
	}
	return out
}

// componentDocExists reports whether a descriptor component exists (compiled
// or not).
func componentDocExists(doc *environmentDoc, key string) bool {
	for _, component := range doc.components {
		if component.key == key {
			return true
		}
	}
	return false
}

// taskAnswerFlagRef reads the learning root's answer.source when it names a
// flag ("component.flag"), not a path.
func taskAnswerFlagRef(tree map[string]TreeFile, classification PackageRootView) string {
	rootPath := classification.RootFile()
	if rootPath == "" {
		return ""
	}
	file, ok := tree[rootPath]
	if !ok {
		return ""
	}
	root, _, err := pkgyaml.ParseYAMLMap(string(file.Content))
	if err != nil {
		return ""
	}
	answer := root.Child("answer")
	if answer == nil || !answer.IsMap() {
		return ""
	}
	if strings.EqualFold(answer.Str("type"), "flag") {
		return answer.Str("source")
	}
	return ""
}

// referencedFlagRefs collects the stage flag references in stable order.
func referencedFlagRefs(stages []CompiledStage) []string {
	refs := []string{}
	for _, stage := range stages {
		if stage.Flag != "" {
			refs = append(refs, stage.Flag)
		}
	}
	return refs
}

func componentExists(template *deployment.Template, key string) bool {
	for _, node := range template.Nodes {
		if node.Key == key {
			return true
		}
	}
	return false
}

// collectStages reads the learning root descriptor for stage definitions.
func collectStages(tree map[string]TreeFile, classification PackageRootView, doc *environmentDoc) {
	rootPath := classification.RootFile()
	if rootPath == "" || classification.RootKind() == "Environment" {
		return
	}
	file, ok := tree[rootPath]
	if !ok {
		return
	}
	root, _, err := pkgyaml.ParseYAMLMap(string(file.Content))
	if err != nil {
		return
	}
	stages := root.Child("stages")
	if stages == nil || !stages.IsSeq() {
		return
	}
	for _, item := range stages.SeqItems() {
		if item == nil || !item.IsMap() {
			continue
		}
		stage := CompiledStage{
			Key:    item.Str("id"),
			Title:  item.Str("title"),
			Flag:   item.Str("flag"),
		}
		if points := item.Str("points"); points != "" {
			fmt.Sscanf(points, "%d", &stage.Points)
		}
		if stage.Key != "" {
			doc.stages = append(doc.stages, stage)
		}
	}
	sortStages(doc.stages)
}

func sortStages(stages []CompiledStage) {
	sort.Slice(stages, func(i, j int) bool { return stages[i].Key < stages[j].Key })
}

// TreeFile is one file of a package tree (path, mode, content) as the
// compiler sees it. project.CommitFile satisfies it structurally.
type TreeFile struct {
	Path    string
	Mode    string
	Content []byte
}
