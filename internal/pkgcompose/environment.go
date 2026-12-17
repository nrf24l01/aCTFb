package pkgcompose

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/nrf24l01/actfb/internal/deployment"
	"github.com/nrf24l01/actfb/internal/pkgyaml"
)

// ProjectAPIVersion is the only accepted grammar version (mirrors the
// project package's PackageAPIVersion).
const ProjectAPIVersion = "actfb.dev/v1"

// parseEnvironment reads one actfb.dev/v1 Environment descriptor (the same
// shallow YAML subset the project package grammar uses) into the compile
// model. Unknown fields are preserved nowhere and never forwarded to the
// native model — a typo cannot smuggle driver options.
func parseEnvironment(content []byte, tree map[string]TreeFile) (*environmentDoc, error) {
	root, _, err := pkgyaml.ParseYAMLMap(string(content))
	if err != nil {
		return nil, err
	}
	apiVersion := root.Str("apiVersion")
	if apiVersion != ProjectAPIVersion {
		return nil, fmt.Errorf("unsupported apiVersion %q (want %s)", apiVersion, ProjectAPIVersion)
	}
	kind := root.Str("kind")
	if kind != "Environment" {
		return nil, fmt.Errorf("descriptor kind %q is not an Environment", kind)
	}

	doc := &environmentDoc{}
	if meta := root.Child("metadata"); meta != nil {
		doc.slug = meta.Str("slug")
		doc.name = meta.Str("name")
	}

	// Networks block.
	if networks := root.Child("networks"); networks != nil && networks.IsMap() {
		doc.networks = map[string]deployment.NetworkSpec{}
		for _, name := range networks.MapKeys() {
			spec := networks.Child(name)
			entry := deployment.NetworkSpec{}
			if spec != nil && spec.IsMap() {
				entry.IPv4 = spec.Str("ipv4")
				entry.DHCP = spec.Str("dhcp") == "true"
				entry.Internet = spec.Str("internet") == "true"
			}
			doc.networks[name] = entry
		}
	}

	// Declared endpoints (compose conversion exposes only these).
	if endpoints := root.Child("endpoints"); endpoints != nil && endpoints.IsSeq() {
		for _, item := range endpoints.SeqItems() {
			if item == nil || !item.IsMap() {
				continue
			}
			decl := endpointDecl{
				Name:     item.Str("name"),
				Service:  item.Str("service"),
				Protocol: item.Str("protocol"),
			}
			if port := item.Str("port"); port != "" {
				parsed, _ := strconv.Atoi(port)
				decl.Port = parsed
			}
			if decl.Service != "" && decl.Name != "" {
				doc.declaredEndpoints = append(doc.declaredEndpoints, decl)
			}
		}
	}

	// Compose reference: services expand into components; only declared
	// endpoints are exposed (spec A06). The compose file sits beside the
	// descriptor in the tree.
	if composeRef := root.Str("compose"); composeRef != "" && tree != nil {
		if composeFile, ok := tree[composeRef]; ok {
			docCompose, err := ParseCompose(string(composeFile.Content))
			if err != nil {
				return nil, err
			}
			if err := appendComposeComponents(doc, docCompose, tree, composeRef); err != nil {
				return nil, err
			}
		} else {
			return nil, fmt.Errorf("compose: referenced file %q is missing from the package", composeRef)
		}
	}

	// Components block: keyed maps.
	if components := root.Child("components"); components != nil && components.IsMap() {
		for _, key := range components.MapKeys() {
			value := components.Child(key)
			component, err := parseComponent(key, value, tree)
			if err != nil {
				return nil, err
			}
			doc.components = append(doc.components, component)
		}
	}
	sort.Slice(doc.components, func(i, j int) bool { return doc.components[i].key < doc.components[j].key })

	return doc, nil
}

// parseComponent reads one component entry.
func parseComponent(key string, value *pkgyaml.MinimalYAMLValue, tree map[string]TreeFile) (componentDoc, error) {
	component := componentDoc{key: key}
	if value == nil || !value.IsMap() {
		return component, fmt.Errorf("component %q is empty", key)
	}
	component.runtime = strings.ToLower(value.Str("runtime"))
	if component.runtime == "" {
		component.runtime = "container"
	}
	if component.runtime != "container" && component.runtime != "vm" {
		return component, fmt.Errorf("component %q has unsupported runtime %q", key, component.runtime)
	}

	if source := value.Child("source"); source != nil && source.IsMap() {
		component.sourceType = strings.ToLower(source.Str("type"))
		component.sourceRef = source.Str("ref")
		component.sourcePath = source.Str("path")
	}

	if resources := value.Child("resources"); resources != nil && resources.IsMap() {
		component.cpu = intField(resources, "cpuMillicores")
		component.memory = intField(resources, "memoryMiB")
		component.disk = intField(resources, "diskMiB")
	}

	// Endpoints: sequence of {name, protocol, port, exposure}.
	if endpoints := value.Child("endpoints"); endpoints != nil && endpoints.IsSeq() {
		for _, item := range endpoints.SeqItems() {
			if item == nil || !item.IsMap() {
				continue
			}
			endpoint := deployment.Endpoint{
				Key:      item.Str("name"),
				Protocol: item.Str("protocol"),
				Exposure: deployment.ExposurePrivate,
			}
			if port := item.Str("port"); port != "" {
				parsed, _ := strconv.Atoi(port)
				endpoint.TargetPort = parsed
			}
			switch item.Str("exposure") {
			case "participant", "public":
				endpoint.Exposure = deployment.ExposurePublic
			case "", "private", "staff", "internal":
				endpoint.Exposure = deployment.ExposurePrivate
			default:
				return component, fmt.Errorf("component %q endpoint %q has unsupported exposure %q", key, endpoint.Key, item.Str("exposure"))
			}
			if endpoint.Key == "" || endpoint.TargetPort <= 0 || endpoint.TargetPort > 65535 {
				return component, fmt.Errorf("component %q endpoint needs a name and a valid port", key)
			}
			component.endpoints = append(component.endpoints, endpoint)
		}
	}

	// Network attachments: keyed maps {ipv4, dhcp}.
	if networks := value.Child("networks"); networks != nil && networks.IsMap() {
		component.networks = map[string]deployment.NodeNetwork{}
		for _, name := range networks.MapKeys() {
			attachment := networks.Child(name)
			entry := deployment.NodeNetwork{Network: name}
			if attachment != nil && attachment.IsMap() {
				entry.IPv4 = attachment.Str("ipv4")
				entry.DHCP = attachment.Str("dhcp") == "true"
			}
			component.networks[name] = entry
		}
	}

	// The context digest pins the component's declared source bytes.
	component.contextDigest = contextDigestFor(tree, component.sourcePath)

	// Flags: sequence of {name, inject}.
	if flags := value.Child("flags"); flags != nil && flags.IsSeq() {
		for _, item := range flags.SeqItems() {
			if item == nil || !item.IsMap() {
				continue
			}
			name := item.Str("name")
			if name == "" {
				return component, fmt.Errorf("component %q has a flag without a name", key)
			}
			component.flags = append(component.flags, name)
		}
	}

	return component, nil
}

// contextDigestFor pins the bytes under one source path (the whole tree when
// the path is "." or empty — the component's build context).
func contextDigestFor(tree map[string]TreeFile, sourcePath string) string {
	trimmed := strings.Trim(strings.TrimPrefix(sourcePath, "./"), "/")
	hash := sha256.New()
	paths := make([]string, 0, len(tree))
	for path := range tree {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	if trimmed == "" || trimmed == "." {
		for _, path := range paths {
			file := tree[path]
			hash.Write([]byte(path))
			hash.Write([]byte{0})
			hash.Write(file.Content)
			hash.Write([]byte{0})
		}
	} else {
		prefix := trimmed + "/"
		for _, path := range paths {
			if !strings.HasPrefix(path, prefix) {
				continue
			}
			file := tree[path]
			hash.Write([]byte(path))
			hash.Write([]byte{0})
			hash.Write(file.Content)
			hash.Write([]byte{0})
		}
	}
	return hex.EncodeToString(hash.Sum(nil))
}

// intField reads an integer field from a parsed node.
func intField(node *pkgyaml.MinimalYAMLValue, key string) int {
	raw := node.Str(key)
	if raw == "" {
		return 0
	}
	parsed, _ := strconv.Atoi(raw)
	return parsed
}

// appendComposeComponents expands compose services into descriptor components.
// The compose declaration never overrides explicit components; declared
// endpoints (from the environment's endpoints list) are the only exposures.
func appendComposeComponents(doc *environmentDoc, compose *ComposeDocument, tree map[string]TreeFile, composeRef string) error {
	// Declared endpoints: the environment's top-level endpoints list drives
	// which service ports are participant-visible.
	declared := map[string]endpointDecl{}
	if doc.declaredEndpoints != nil {
		for _, decl := range doc.declaredEndpoints {
			declared[decl.Service] = decl
		}
	}
	existing := map[string]bool{}
	for _, component := range doc.components {
		existing[component.key] = true
	}
	for _, name := range composeServiceNames(compose) {
		service := compose.Services[name]
		if existing[name] {
			continue // explicit descriptor components win
		}
		component := componentDoc{key: name, runtime: "container"}
		if service.Image != "" && strings.Contains(service.Image, "@sha256:") {
			component.sourceType = "oci"
			component.sourceRef = service.Image
		} else {
			component.sourceType = "local"
			component.sourcePath = service.Build.Context
		}
		// Environment variables become literal env on the node.
		component.environment = service.Environment
		// Endpoint only when the environment declares it for this service.
		if decl, ok := declared[name]; ok {
			endpoint := deployment.Endpoint{
				Key:      decl.Name,
				Protocol: decl.Protocol,
				Exposure: deployment.ExposurePublic,
			}
			if decl.Port > 0 {
				endpoint.TargetPort = decl.Port
			} else if len(service.Ports) > 0 {
				endpoint.TargetPort = service.Ports[0].Container
			}
			component.endpoints = append(component.endpoints, endpoint)
		}
		component.contextDigest = contextDigestFor(tree, service.Build.Context)
		doc.components = append(doc.components, component)
	}
	// Unsupported keys anywhere in the compose file are compile diagnostics.
	for _, name := range composeServiceNames(compose) {
		for _, unsupported := range compose.Services[name].Unsupported {
			doc.diagnostics = append(doc.diagnostics, pkgyaml.Diagnostic{
				Path: composeRef + "#" + name, Severity: "warning", Code: "COMPOSE_UNSUPPORTED_KEY",
				Message: fmt.Sprintf("compose key %q is not supported and was not applied", unsupported),
				Repair:  "convert the service to the native component grammar or remove the key",
			})
		}
	}
	return nil
}

// composeServiceNames returns the service names in stable order.
func composeServiceNames(compose *ComposeDocument) []string {
	names := make([]string, 0, len(compose.Services))
	for name := range compose.Services {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}
