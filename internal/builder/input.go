// Package builder owns immutable image builds. Input identity is a hash over
// the effective build context (not the whole project tree), the recipe,
// platform and builder version. Two workers racing on the same input must
// converge; description and canvas edits never rebuild because they are
// excluded from the context.
package builder

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"strings"

	"github.com/nrf24l01/actfb/internal/project"
)

// Recipe is the instructor- or author-pinned build recipe.
type Recipe struct {
	Dockerfile string            `json:"dockerfile"`
	Context    string            `json:"context"`
	Arguments  map[string]string `json:"arguments,omitempty"`
	Target     string            `json:"target,omitempty"`
}

// BuilderVersion participates in the input hash: a new builder invalidates
// cached outputs deliberately.
const BuilderVersion = "v1"

// excludedContextPrefixes never enter a learner build context: private tests,
// canvas metadata, git internals and unrelated trees stay out even if the
// Dockerfile requests them.
var excludedContextPrefixes = []string{
	".git", ".actfb", "solution", "hints", "suites/staff", "scoring",
}

// BuildContext extracts the effective build context from the project tree:
// files under the recipe context root, minus exclusions, with the Dockerfile
// always included when it sits inside the context.
func BuildContext(tree map[string]project.CommitFile, recipe Recipe) map[string]project.CommitFile {
	contextRoot := strings.TrimPrefix(strings.Trim(recipe.Context, "./"), ".")
	if contextRoot == "" || contextRoot == "." {
		contextRoot = ""
	}
	out := map[string]project.CommitFile{}
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	for _, path := range paths {
		if excludedPath(path) {
			continue
		}
		if contextRoot != "" && !strings.HasPrefix(path, contextRoot+"/") && path != contextRoot {
			continue
		}
		out[path] = tree[path]
	}
	// The Dockerfile is resolved relative to the project root when the recipe
	// names it; include it when it survived the context root filter or sits
	// above the context (a common single-component layout).
	if dockerfile := recipe.Dockerfile; dockerfile != "" {
		if _, ok := out[dockerfile]; !ok {
			if file, ok := tree[dockerfile]; ok && !excludedPath(dockerfile) {
				out[dockerfile] = file
			}
		}
	}
	return out
}

// excludedPath reports build-context exclusions.
func excludedPath(path string) bool {
	for _, prefix := range excludedContextPrefixes {
		if path == prefix || strings.HasPrefix(path, prefix+"/") {
			return true
		}
	}
	return false
}

// BuildRequest is one immutable build input.
type BuildRequest struct {
	Tree       map[string]project.CommitFile
	Recipe     Recipe
	Platform   string
	TrustScope string // author | checker | platform
}

// BuildResult is the sealed build output.
type BuildResult struct {
	ImageID     string   `json:"imageId"`
	ImageDigest string   `json:"imageDigest"`
	Platform    string   `json:"platform"`
	LogsTail    []string `json:"logsTail,omitempty"`
	DurationMS  int64    `json:"durationMs"`
}

// InputHash computes the canonical build input identity: hash of the context
// tree, recipe, platform and builder version. Unrelated description/canvas
// edits are excluded by BuildContext and therefore never rebuild.
func InputHash(tree map[string]project.CommitFile, recipe Recipe, platform, builderVersion string) string {
	context := BuildContext(tree, recipe)
	hash := sha256.New()
	hash.Write([]byte(builderVersion))
	hash.Write([]byte{0})
	hash.Write([]byte(platform))
	hash.Write([]byte{0})
	hash.Write([]byte(recipe.Dockerfile))
	hash.Write([]byte{0})
	hash.Write([]byte(recipe.Context))
	hash.Write([]byte{0})
	hash.Write([]byte(recipe.Target))
	hash.Write([]byte{0})
	// Arguments in sorted key order.
	argKeys := make([]string, 0, len(recipe.Arguments))
	for key := range recipe.Arguments {
		argKeys = append(argKeys, key)
	}
	sort.Strings(argKeys)
	for _, key := range argKeys {
		hash.Write([]byte(key))
		hash.Write([]byte("="))
		hash.Write([]byte(recipe.Arguments[key]))
		hash.Write([]byte{0})
	}
	// Context files in sorted path order with modes and content.
	for _, path := range sortedContextPaths(context) {
		file := context[path]
		hash.Write([]byte(path))
		hash.Write([]byte{0})
		hash.Write([]byte(file.Mode))
		hash.Write([]byte{0})
		hash.Write(file.Content)
		hash.Write([]byte{0})
	}
	return hex.EncodeToString(hash.Sum(nil))
}

func sortedContextPaths(context map[string]project.CommitFile) []string {
	paths := make([]string, 0, len(context))
	for path := range context {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	return paths
}

// parseImageID trims docker's image-id output.
func parseImageID(raw string) string {
	return strings.TrimSpace(raw)
}

var _ = fmt.Sprintf
