package pkgcompose

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/nrf24l01/actfb/internal/pkgyaml"
)

// ComposePort is one declared port mapping. Publication moves to core: only
// the container port is meaningful, the host side is recorded for review.
type ComposePort struct {
	Host      int
	Container int
	Protocol  string
}

// ComposeBuild is a build declaration.
type ComposeBuild struct {
	Context   string
	Dockerfile string
}

// ComposeService is one service with its supported fields and the list of
// unsupported keys encountered (never silently dropped).
type ComposeService struct {
	Image       string
	Build       ComposeBuild
	Command     []string
	Environment map[string]string
	Ports       []ComposePort
	DependsOn   []string
	Unsupported []string
}

// ComposeDocument is the parsed compose file.
type ComposeDocument struct {
	Services map[string]*ComposeService
}

// interpolationPattern detects ${…} and $VAR references: host environment
// interpolation is not performed, so any reference is an error.
var interpolationPattern = regexp.MustCompile(`\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*`)

// supportedServiceKeys are the compose keys the converter understands.
var supportedServiceKeys = map[string]bool{
	"image": true, "build": true, "command": true, "environment": true,
	"ports": true, "depends_on": true, "expose": true, "restart": true,
	"user": true, "working_dir": true, "entrypoint": true, "hostname": true,
}

// ParseCompose parses one compose file into typed services. Only a bounded
// safe subset is supported: services with image/build/command/environment/
// ports/depends_on. Every unsupported key is listed with its location;
// interpolation references are an error (no host environment interpolation,
// per the spec).
func ParseCompose(text string) (*ComposeDocument, error) {
	root, _, err := pkgyaml.ParseYAMLMap(text)
	if err != nil {
		return nil, err
	}
	if interpolationPattern.MatchString(text) {
		return nil, fmt.Errorf("compose: environment interpolation ${...} is not supported; pin literal values or declared inputs")
	}
	services := root.Child("services")
	if services == nil || !services.IsMap() {
		return nil, fmt.Errorf("compose: no services block")
	}
	doc := &ComposeDocument{Services: map[string]*ComposeService{}}
	for _, name := range services.MapKeys() {
		service, err := parseComposeService(name, services.Child(name))
		if err != nil {
			return nil, err
		}
		doc.Services[name] = service
	}
	return doc, nil
}

// parseComposeService reads one service entry.
func parseComposeService(name string, value *pkgyaml.MinimalYAMLValue) (*ComposeService, error) {
	service := &ComposeService{Environment: map[string]string{}}
	if value == nil || !value.IsMap() {
		return service, nil
	}
	for _, key := range value.MapKeys() {
		field := value.Child(key)
		if !supportedServiceKeys[key] {
			// Record the unsupported key with the service location; the
			// review dialog lists every one (spec: list every unsupported key
			// and location, reject partial conversion).
			service.Unsupported = append(service.Unsupported, name+"."+key)
			continue
		}
		switch key {
		case "image":
			service.Image = field.Scalar()
			if service.Image != "" && !strings.Contains(service.Image, "@sha256:") {
				service.Unsupported = append(service.Unsupported, name+".image(unpinned)")
			}
		case "build":
			if field.IsMap() {
				service.Build.Context = field.Str("context")
				service.Build.Dockerfile = field.Str("dockerfile")
			} else {
				service.Build.Context = field.Scalar()
			}
		case "command":
			if field.IsSeq() {
				for _, item := range field.SeqItems() {
					service.Command = append(service.Command, item.Scalar())
				}
			} else {
				service.Command = strings.Fields(field.Scalar())
			}
		case "environment":
			if field.IsMap() {
				field.Range(func(envKey string, envValue *pkgyaml.MinimalYAMLValue) {
					service.Environment[envKey] = envValue.Scalar()
				})
			} else if field.IsSeq() {
				for _, item := range field.SeqItems() {
					parts := strings.SplitN(item.Scalar(), "=", 2)
					if len(parts) == 2 {
						service.Environment[parts[0]] = parts[1]
					}
				}
			}
		case "ports":
			if field.IsSeq() {
				for _, item := range field.SeqItems() {
					port, err := parseComposePort(item.Scalar())
					if err != nil {
						return service, fmt.Errorf("compose: service %q port %q: %w", name, item.Scalar(), err)
					}
					service.Ports = append(service.Ports, port)
				}
			}
		case "depends_on":
			if field.IsSeq() {
				for _, item := range field.SeqItems() {
					service.DependsOn = append(service.DependsOn, item.Scalar())
				}
			} else if field.IsMap() {
				field.Range(func(dep string, _ *pkgyaml.MinimalYAMLValue) {
					service.DependsOn = append(service.DependsOn, dep)
				})
			}
		}
	}
	return service, nil
}

// parseComposePort reads one "host:container", "container" or
// "host:container/proto" mapping.
func parseComposePort(raw string) (ComposePort, error) {
	port := ComposePort{Protocol: "tcp"}
	text := strings.TrimSpace(raw)
	if strings.HasPrefix(text, "\"") && strings.HasSuffix(text, "\"") {
		text = strings.Trim(text, "\"")
	}
	if proto := strings.SplitN(text, "/", 2); len(proto) == 2 {
		port.Protocol = proto[1]
		text = proto[0]
	}
	parts := strings.Split(text, ":")
	switch len(parts) {
	case 1:
		parsed, err := strconv.Atoi(parts[0])
		if err != nil {
			return port, fmt.Errorf("invalid port %q", raw)
		}
		port.Container = parsed
	case 2:
		host, err := strconv.Atoi(parts[0])
		if err != nil {
			return port, fmt.Errorf("invalid host port %q", raw)
		}
		container, err := strconv.Atoi(parts[1])
		if err != nil {
			return port, fmt.Errorf("invalid container port %q", raw)
		}
		port.Host, port.Container = host, container
	default:
		return port, fmt.Errorf("invalid port mapping %q", raw)
	}
	if port.Container <= 0 || port.Container > 65535 {
		return port, fmt.Errorf("container port out of range in %q", raw)
	}
	return port, nil
}
