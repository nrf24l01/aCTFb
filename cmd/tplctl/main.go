// tplctl is the operator-side authoring tool for runtime instance templates:
// it scaffolds a starter manifest, validates one offline (parse + the full
// platform validator, no server or database), and renders the parameterized
// result so an author sees exactly what the worker will provision.
//
// It is deliberately offline: publish/allowlist/bind stay on the server
// (admin UI or API) because they mutate authoritative state. This tool only
// reads files and writes to stdout.
//
// Usage:
//
//	tplctl scaffold                          write a starter manifest to stdout
//	tplctl validate manifest.yaml [--files DIR]
//	tplctl render manifest.yaml [--param KEY=VALUE]... [--files DIR]
//
// Exit codes: 0 valid/rendered, 1 error-severity findings or hard failure,
// 2 usage error.
package main

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/nrf24l01/actfb/internal/deployment"
)

const (
	exitOK    = 0
	exitFail  = 1
	exitUsage = 2
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		usage(stderr)
		return exitUsage
	}
	switch args[0] {
	case "scaffold":
		fmt.Fprint(stdout, scaffoldManifest())
		return exitOK
	case "validate":
		return cmdValidate(args[1:], stdout, stderr)
	case "render":
		return cmdRender(args[1:], stdout, stderr)
	case "board":
		return cmdServerBoard(args[1:], stdout, stderr)
	case "board-publish":
		return cmdServerBoardPublish(args[1:], stdout, stderr)
	case "publish":
		return cmdServerPublish(args[1:], stdout, stderr)
	case "allowlist":
		return cmdServerAllowlist(args[1:], stdout, stderr)
	case "task-instance":
		return cmdServerTaskInstance(args[1:], stdout, stderr)
	case "pentest-bind":
		return cmdServerPentestBind(args[1:], stdout, stderr)
	case "instance":
		return cmdServerInstance(args[1:], stdout, stderr)
	case "verify":
		return cmdServerVerify(args[1:], stdout, stderr)
	case "-h", "--help", "help":
		usage(stdout)
		return exitOK
	default:
		fmt.Fprintf(stderr, "tplctl: unknown command %q\n\n", args[0])
		usage(stderr)
		return exitUsage
	}
}

// splitFlags separates flag arguments (--flag [value]) from positional
// arguments so users may write flags before or after the manifest path.
func splitFlags(args []string, takesValue map[string]bool) (flags []string, positionals []string) {
	for index := 0; index < len(args); index++ {
		arg := args[index]
		if strings.HasPrefix(arg, "--") || strings.HasPrefix(arg, "-") {
			flags = append(flags, arg)
			name := strings.TrimLeft(arg, "-")
			if takesValue[name] && index+1 < len(args) && !strings.HasPrefix(args[index+1], "-") {
				flags = append(flags, args[index+1])
				index++
			}
			continue
		}
		positionals = append(positionals, arg)
	}
	return flags, positionals
}

func usage(w io.Writer) {
	fmt.Fprint(w, `tplctl — runtime instance template authoring tool

Usage:
  tplctl scaffold
      Print a starter CONTAINER manifest (validates clean).
  tplctl validate <manifest.yaml> [--files DIR]
      Parse and run the full platform validator offline. Exit 1 when any
      error-severity finding is reported; warnings print but do not fail.
  tplctl render <manifest.yaml> [--param KEY=VALUE]... [--files DIR]
      Render nodes exactly as the instance worker would provision them.
      Generated values (passwords/hex) are preview placeholders — real
      values are sealed per instance at provisioning time.
  tplctl board --slug S --name N [--module M --module-type TASKS|PENTEST]
      Create a test board (and module) on a live backend.
  tplctl publish <manifest.yaml> [--template UUID] [--note N] --files DIR
      Create or update the draft and publish an immutable version.
  tplctl allowlist --template U --version N --board U [--module U] --integration U
      Approve the exact version for the board/module scope.
  tplctl task-instance --board U --module U --template U --version N
      Create an INSTANCE task bound to the approved version.
  tplctl pentest-bind --board U --module U --template U --version N
      Bind the approved version to a PENTEST module config.
  tplctl instance --board U --module U --task U [--action start|destroy|reset] [--wait]
      Start/poll/destroy the caller's instance and print endpoints.
  tplctl verify <manifest.yaml> --integration U
      End-to-end: board + module → publish → allowlist → task → publish
      board → start → wait RUNNING → print endpoints → destroy.

Guides (github.com/nrf24l01/aCTFb):
  docs/instances.md                    full authoring → publish → allowlist →
                                       bind → lifecycle reference, failure-mode
                                       table, and diagnostics
  docs/production.md                   operator deployment of the bundle
  docs/examples/deployments/           ready-to-adapt deployment scenarios
                                       (minimal, bundled-s3, external-s3, full)
  docs/examples/deployments/full/      the shape needed for instances, A+D
                                       checkers on runner machines, and
                                       pentest labs
  Workflow: scaffold → validate → publish in the admin UI (Templates) →
  allowlist the exact version for your board/module → bind it to an INSTANCE
  task or pentest module config → participants start it.
`)
}

// cmdValidate parses the manifest and runs the full platform validator.
// filesDirFlag carries --files from offline commands; server publish/verify
// reuse it for package files.
var filesDirFlag = new(string)

func cmdValidate(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("validate", flag.ContinueOnError)
	filesDir := filesDirFlag
	fs.StringVar(filesDir, "files", "", "directory of package files referenced by the manifest")
	flags, positionals := splitFlags(args, map[string]bool{"files": true})
	if err := fs.Parse(flags); err != nil {
		return exitUsage
	}
	if len(positionals) != 1 {
		fmt.Fprintln(stderr, "tplctl validate: exactly one manifest path is required")
		return exitUsage
	}
	args = positionals
	raw, err := os.ReadFile(args[0])
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}

	template, findings := deployment.ParseManifest(raw)
	if template == nil {
		printFindings(stdout, findings)
		return exitFail
	}

	files, fileErr := readFilesDir(*filesDirFlag)
	if fileErr != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", fileErr)
		return exitFail
	}

	result, err := deployment.ValidateTemplate(context.Background(), template, files, nil)
	if err != nil {
		// A parse-stage failure: findings were returned alongside nil template.
		printFindings(stdout, findings)
		return exitFail
	}
	all := append(append([]deployment.Finding{}, findings...), result.Findings...)
	printFindings(stdout, all)

	for _, finding := range all {
		if finding.Severity == deployment.SeverityError {
			return exitFail
		}
	}
	fmt.Fprintf(stdout, "manifest OK: %d node(s), %d file(s), %d check(s)\n",
		len(template.Nodes), len(files), len(template.Checks))
	return exitOK
}

// cmdRender renders the manifest with the supplied parameters and preview
// placeholder generated values.
func cmdRender(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("render", flag.ContinueOnError)
	filesDir := filesDirFlag
	fs.StringVar(filesDir, "files", "", "directory of package files referenced by the manifest")
	params := multiFlag{}
	fs.Var(&params, "param", "parameter KEY=VALUE (repeatable)")
	flags, positionals := splitFlags(args, map[string]bool{"files": true, "param": true})
	if err := fs.Parse(flags); err != nil {
		return exitUsage
	}
	if len(positionals) != 1 {
		fmt.Fprintln(stderr, "tplctl render: exactly one manifest path is required")
		return exitUsage
	}
	args = positionals
	raw, err := os.ReadFile(args[0])
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}

	template, findings := deployment.ParseManifest(raw)
	if template == nil {
		printFindings(stdout, findings)
		return exitFail
	}

	files, fileErr := readFilesDir(*filesDirFlag)
	if fileErr != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", fileErr)
		return exitFail
	}

	parameterValues := map[string]string{}
	for _, kv := range params {
		key, value, ok := strings.Cut(kv, "=")
		if !ok {
			fmt.Fprintf(stderr, "tplctl: --param must be KEY=VALUE, got %q\n", kv)
			return exitUsage
		}
		parameterValues[key] = value
	}

	generated := previewGeneratedValues(template)

	rendered, err := deployment.Render(context.Background(), deployment.RenderInput{
		Template:   *template,
		Files:      files,
		Parameters: parameterValues,
		Generated:  generated,
	})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: render failed: %v\n", err)
		return exitFail
	}

	encoder := json.NewEncoder(stdout)
	encoder.SetIndent("", "  ")
	_ = encoder.Encode(rendered)
	return exitOK
}

// previewGeneratedValues fills every declared generated value with a local
// preview placeholder of the right shape. Real values are sealed per instance
// by the orchestrator; these exist so templates with generated references
// render end to end.
func previewGeneratedValues(template *deployment.Template) map[string]string {
	values := map[string]string{}
	for _, generated := range template.Generated {
		switch strings.ToLower(generated.Kind) {
		case "hex":
			values[generated.Key] = randomString(generated.Length, hex.EncodeToString)
		case "base64":
			values[generated.Key] = randomString(generated.Length, base64.RawURLEncoding.EncodeToString)
		case "uuid":
			values[generated.Key] = randomUUID()
		default: // password and any unknown kind: printable random
			values[generated.Key] = randomString(generated.Length, randomPrintable)
		}
	}
	return values
}

func randomString(length int, encode func([]byte) string) string {
	if length <= 0 {
		length = 24
	}
	raw := make([]byte, (length+1)/2)
	if _, err := rand.Read(raw); err != nil {
		return strings.Repeat("x", length)
	}
	encoded := encode(raw)
	if len(encoded) < length {
		encoded = strings.Repeat(encoded, length/len(encoded)+1)
	}
	return encoded[:length]
}

func randomUUID() string {
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return "00000000-0000-0000-0000-000000000000"
	}
	hexed := hex.EncodeToString(raw)
	return strings.Join([]string{
		hexed[0:8], hexed[8:12], hexed[12:16], hexed[16:20], hexed[20:32],
	}, "-")
}

func randomPrintable(raw []byte) string {
	const charset = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	out := make([]byte, len(raw))
	for index, b := range raw {
		out[index] = charset[int(b)%len(charset)]
	}
	return string(out)
}

// multiFlag collects repeated string flags.
type multiFlag []string

func (m *multiFlag) String() string { return strings.Join(*m, ", ") }
func (m *multiFlag) Set(value string) error {
	*m = append(*m, value)
	return nil
}

// readFilesDir loads every regular file under dir keyed by its relative
// slash path. An empty dir path means no package files.
func readFilesDir(dir string) (map[string][]byte, error) {
	files := map[string][]byte{}
	if dir == "" {
		return files, nil
	}
	err := filepath.WalkDir(dir, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		content, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		relative, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}
		files[filepath.ToSlash(relative)] = content
		return nil
	})
	if err != nil {
		return nil, err
	}
	return files, nil
}

// printFindings renders findings in a stable, greppable order.
func printFindings(stdout io.Writer, findings []deployment.Finding) {
	if len(findings) == 0 {
		fmt.Fprintln(stdout, "no findings")
		return
	}
	sorted := append([]deployment.Finding{}, findings...)
	sort.Slice(sorted, func(i, j int) bool {
		if sorted[i].Path != sorted[j].Path {
			return sorted[i].Path < sorted[j].Path
		}
		return sorted[i].Code < sorted[j].Code
	})
	for _, finding := range sorted {
		fmt.Fprintf(stdout, "%s\t%s\t%s\n", severityLabel(finding.Severity), finding.Path, finding.Message)
		if finding.Code != "" {
			fmt.Fprintf(stdout, "  code: %s\n", finding.Code)
		}
	}
}

func severityLabel(severity string) string {
	switch severity {
	case deployment.SeverityError:
		return "ERROR"
	case deployment.SeverityWarning:
		return "WARNING"
	default:
		return "INFO"
	}
}

// scaffoldManifest returns a starter manifest that validates clean.
func scaffoldManifest() string {
	return `apiVersion: actfb.dev/v1alpha1
kind: DeploymentTemplate
metadata:
  name: My lab
  slug: my-lab
  description: Describe what this lab teaches and what the participant must do
parameters: []
generated: []
nodes:
  - key: web
    name: Web service
    kind: CONTAINER
    source:
      type: OCI_IMAGE
      # Digest-pinned references are mandatory; tags are rejected at publish.
      ref: docker.io/library/alpine@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc
    resources:
      cpuMillicores: 250
      memoryMiB: 256
      diskMiB: 256
    endpoints:
      - key: web-http
        protocol: tcp
        targetPort: 80
        exposure: PRIVATE
checks:
  - kind: tcp
    node: web
    endpoint: web-http
lifecycle:
  reset: RECREATE

# Validate offline:   tplctl validate this-file.yaml
# Preview rendering:  tplctl render this-file.yaml --param difficulty=hard
# Full guide:         https://github.com/nrf24l01/aCTFb/blob/main/docs/instances.md
# Next steps (admin UI): publish this draft, allowlist the version for your
# board/module, bind it to an INSTANCE task or pentest module config.
`
}
