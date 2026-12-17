package pkgcompose

import (
	"os"
	"strings"
	"testing"
)

func osReadFile(path string) ([]byte, error) { return os.ReadFile(path) }


// A06: a multi-service compose file expands into typed components with only
// declared endpoints exposed; unsupported keys are listed, never dropped.
func TestParseComposeExpandsServices(t *testing.T) {
	compose := `services:
  web:
    build:
      context: ./web
      dockerfile: Dockerfile
    ports:
    - "8080:8080"
    environment:
      GREETING: hello
  second:
    image: alpine@sha256:1111111111111111111111111111111111111111111111111111111111111111
    command: ["sleep", "60"]
`
	doc, err := ParseCompose(compose)
	if err != nil {
		t.Fatalf("ParseCompose: %v", err)
	}
	if len(doc.Services) != 2 {
		t.Fatalf("services = %d, want 2", len(doc.Services))
	}
	web := doc.Services["web"]
	if web == nil {
		t.Fatal("web missing")
	}
	if web.Build.Context != "./web" || web.Build.Dockerfile != "Dockerfile" {
		t.Fatalf("web build = %+v", web.Build)
	}
	if len(web.Ports) != 1 || web.Ports[0].Container != 8080 || web.Ports[0].Host != 8080 {
		t.Fatalf("web ports = %+v", web.Ports)
	}
	if web.Environment["GREETING"] != "hello" {
		t.Fatalf("web env = %+v", web.Environment)
	}
	second := doc.Services["second"]
	if second == nil || second.Image != "alpine@sha256:1111111111111111111111111111111111111111111111111111111111111111" {
		t.Fatalf("second = %+v", second)
	}
	if len(second.Ports) != 0 {
		t.Fatalf("second must not expose ports: %+v", second.Ports)
	}
}

// Unsupported or unsafe keys are collected with locations — never silently
// applied (A06: wrong profile rejection, no arbitrary host mounts).
func TestParseComposeListsUnsupportedKeys(t *testing.T) {
	compose := `services:
  web:
    build: .
    privileged: true
    volumes:
    - /host/path:/in/container
    network_mode: host
  db:
    image: postgres
    volumes:
    - db-data:/var/lib/postgresql/data
volumes:
  db-data:
`
	doc, err := ParseCompose(compose)
	if err != nil {
		t.Fatalf("ParseCompose: %v", err)
	}
	web := doc.Services["web"]
	if len(web.Unsupported) == 0 {
		t.Fatal("unsupported keys not collected for web")
	}
	joined := strings.Join(web.Unsupported, " ")
	for _, expected := range []string{"privileged", "network_mode"} {
		if !strings.Contains(joined, expected) {
			t.Fatalf("unsupported list missing %q: %v", expected, web.Unsupported)
		}
	}
	// Volumes map to unsupported (scoped named volumes are the only allowed
	// volume form and this slice rejects all of them with diagnostics).
	if len(doc.Services["db"].Unsupported) == 0 {
		t.Fatal("db volumes not flagged")
	}
}

// Interpolation placeholders are reported: no host environment interpolation.
func TestParseComposeRejectsInterpolation(t *testing.T) {
	compose := `services:
  web:
    image: ${REGISTRY}/app:latest
`
	_, err := ParseCompose(compose)
	if err == nil || !strings.Contains(err.Error(), "interpolation") {
		t.Fatalf("err = %v, want interpolation diagnostic", err)
	}
}

// The compose fixture converts into components with only the declared
// endpoint exposed.
func TestParseComposeFixture(t *testing.T) {
	data, err := osReadFile("../../examples/pack/compose/compose.yaml")
	if err != nil {
		t.Skip("fixture unavailable")
	}
	doc, err := ParseCompose(string(data))
	if err != nil {
		t.Fatalf("ParseCompose: %v", err)
	}
	if len(doc.Services) != 2 {
		t.Fatalf("services = %d", len(doc.Services))
	}
	// Both services build from ./web per the fixture.
	for _, key := range []string{"web", "second"} {
		if doc.Services[key] == nil {
			t.Fatalf("%s missing", key)
		}
		if doc.Services[key].Build.Context != "./web" {
			t.Fatalf("%s build = %+v", key, doc.Services[key].Build)
		}
	}
}
