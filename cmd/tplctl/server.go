// Server-side tplctl commands: publish/allowlist/bind/start/test against a
// live backend using an admin session.
//
// Auth: --token, or --username with --password / ACTFB_TPLCTL_PASSWORD.
// Admin accounts are created via the backend CLI (`backend admin create`)
// and promoted with `backend admin promote`; they are email-verified, so
// login issues tokens immediately.
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"

	"github.com/nrf24l01/actfb/internal/deployment"
	"os"
	"strings"
	"time"
)

const defaultBaseURL = "http://127.0.0.1:8080"

// randomHex returns hex-encoded entropy for slug/idempotency keys.
func randomHex(bytesCount int) string {
	raw := make([]byte, bytesCount)
	if _, err := rand.Read(raw); err != nil {
		return strings.Repeat("0", bytesCount*2)
	}
	return hex.EncodeToString(raw)
}

// apiClient is the minimal admin HTTP client for the server commands.
type apiClient struct {
	base  string
	token string
	http  *http.Client
}

func newAPIClient(base, token string) *apiClient {
	return &apiClient{
		base:  strings.TrimRight(base, "/"),
		token: token,
		http:  &http.Client{Timeout: 60 * time.Second},
	}
}

type apiResponse struct {
	status int
	body   []byte
}

func (c *apiClient) do(ctx context.Context, method, path string, payload any) (apiResponse, error) {
	var reader io.Reader
	if payload != nil {
		encoded, err := json.Marshal(payload)
		if err != nil {
			return apiResponse{}, err
		}
		reader = bytes.NewReader(encoded)
	}
	request, err := http.NewRequestWithContext(ctx, method, c.base+path, reader)
	if err != nil {
		return apiResponse{}, err
	}
	request.Header.Set("Accept", "application/json")
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		request.Header.Set("Authorization", "Bearer "+c.token)
	}
	// Start/extend/reset/destroy require an idempotency key; generate one for
	// every mutating call (safe: replays return the original result).
	if method != http.MethodGet && method != http.MethodHead {
		request.Header.Set("Idempotency-Key", "tplctl-"+randomHex(16))
	}
	response, err := c.http.Do(request)
	if err != nil {
		return apiResponse{}, err
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return apiResponse{}, err
	}
	return apiResponse{status: response.StatusCode, body: body}, nil
}

func (c *apiClient) require(ctx context.Context, method, path string, wantStatus int, payload any) (apiResponse, error) {
	response, err := c.do(ctx, method, path, payload)
	if err != nil {
		return response, err
	}
	if response.status != wantStatus {
		return response, fmt.Errorf("%s %s: HTTP %d (want %d): %s",
			method, path, response.status, wantStatus, strings.TrimSpace(string(response.body)))
	}
	return response, nil
}

func decodeJSON(response apiResponse, target any) error {
	if err := json.Unmarshal(response.body, target); err != nil {
		return fmt.Errorf("decode response: %w (body: %.200s)", err, string(response.body))
	}
	return nil
}

// apiConfig carries the shared connection flags for server commands.
type apiConfig struct {
	base     string
	token    string
	username string
	password string
}

func bindAPIFlags(fs *flag.FlagSet, c *apiConfig) {
	fs.StringVar(&c.base, "base", defaultBaseURL, "backend base URL")
	fs.StringVar(&c.token, "token", os.Getenv("ACTFB_TOKEN"), "admin bearer token")
	fs.StringVar(&c.username, "username", os.Getenv("ACTFB_TPLCTL_USER"), "admin username (login alternative to --token)")
	fs.StringVar(&c.password, "password", os.Getenv("ACTFB_TPLCTL_PASSWORD"), "admin password")
}

// resolveToken returns the bearer token: explicit --token wins, otherwise one
// username/password login is performed.
func (c *apiConfig) resolveToken() (string, error) {
	if c.token != "" {
		return c.token, nil
	}
	if c.username == "" || c.password == "" {
		return "", errors.New("no credentials: pass --token, or --username with --password/ACTFB_TPLCTL_PASSWORD")
	}
	client := newAPIClient(c.base, "")
	login, err := client.require(context.Background(), http.MethodPost,
		"/api/v2/auth/login", http.StatusOK,
		map[string]string{"username": c.username, "password": c.password})
	if err != nil {
		return "", err
	}
	var body struct {
		AccessToken string `json:"accessToken"`
	}
	if err := decodeJSON(login, &body); err != nil {
		return "", err
	}
	if body.AccessToken == "" {
		return "", errors.New("login response had no access token")
	}
	return body.AccessToken, nil
}

// tplFile is the wire shape for draft package files.
type tplFile struct {
	Path          string `json:"path"`
	ContentBase64 string `json:"contentBase64"`
}

// cmdServerPublish creates (or updates) a template draft from a manifest and
// publishes it as a new immutable version.
func cmdServerPublish(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("publish", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	templateUUID := fs.String("template", "", "existing template UUID (updates its draft); empty creates a new template")
	note := fs.String("note", "tplctl publish", "immutable version note")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	positionals := fs.Args()
	if len(positionals) != 1 {
		fmt.Fprintln(stderr, "tplctl publish: exactly one manifest path is required")
		return exitUsage
	}

	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)
	ctx := context.Background()

	raw, err := os.ReadFile(positionals[0])
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	files, err := readFilesDir(*filesDirFlag)
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	wireFiles := make([]tplFile, 0, len(files))
	for path, content := range files {
		wireFiles = append(wireFiles, tplFile{
			Path:          path,
			ContentBase64: base64.StdEncoding.EncodeToString(content),
		})
	}

	draft := map[string]any{
		"manifestYaml": string(raw),
		"files":        wireFiles,
	}

	var templateID string
	if *templateUUID != "" {
		templateID = *templateUUID
		if _, err := client.require(ctx, http.MethodPut,
			"/api/v2/admin/deployment-templates/"+templateID+"/draft",
			http.StatusOK, draft); err != nil {
			fmt.Fprintf(stderr, "tplctl: update draft: %v\n", err)
			return exitFail
		}
	} else {
		created, err := client.require(ctx, http.MethodPost,
			"/api/v2/admin/deployment-templates", http.StatusCreated, draft)
		if err != nil {
			fmt.Fprintf(stderr, "tplctl: create template: %v\n", err)
			return exitFail
		}
		var body struct {
			UUID string `json:"uuid"`
		}
		if err := decodeJSON(created, &body); err != nil {
			fmt.Fprintf(stderr, "tplctl: %v\n", err)
			return exitFail
		}
		templateID = body.UUID
	}

	published, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/deployment-templates/"+templateID+"/publish",
		http.StatusCreated, map[string]string{"versionNote": *note})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: publish: %v\n", err)
		return exitFail
	}
	var versionBody struct {
		Version int    `json:"version"`
		UUID    string `json:"uuid"`
	}
	if err := decodeJSON(published, &versionBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}

	fmt.Fprintf(stdout, "template %s version %d published\n", templateID, versionBody.Version)
	fmt.Fprintf(stdout, "next: tplctl allowlist --template %s --version %d ...\n",
		templateID, versionBody.Version)
	return exitOK
}

// cmdServerAllowlist approves an exact version for a board/module scope.
func cmdServerAllowlist(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("allowlist", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	template := fs.String("template", "", "template UUID")
	version := fs.Int("version", 0, "published version number")
	board := fs.String("board", "", "board UUID")
	module := fs.String("module", "", "module UUID (optional; empty = whole board)")
	integration := fs.String("integration", "", "compute integration UUID (target)")
	kind := fs.String("kind", "CONTAINER", "target kind: CONTAINER or VM")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	if *template == "" || *version == 0 || *board == "" || *integration == "" {
		fmt.Fprintln(stderr, "tplctl allowlist: --template, --version, --board and --integration are required")
		return exitUsage
	}

	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)

	// Resolve the version row id from the immutable version number.
	versionsResponse, err := client.require(context.Background(), http.MethodGet,
		"/api/v2/admin/deployment-templates/"+*template+"/versions?limit=100&offset=0",
		http.StatusOK, nil)
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: list versions: %v\n", err)
		return exitFail
	}
	var versionsBody struct {
		Items []struct {
			UUID    string `json:"uuid"`
			Version int    `json:"version"`
		} `json:"items"`
	}
	if err := decodeJSON(versionsResponse, &versionsBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	versionUUID := ""
	for _, item := range versionsBody.Items {
		if item.Version == *version {
			versionUUID = item.UUID
			break
		}
	}
	if versionUUID == "" {
		fmt.Fprintf(stderr, "tplctl: version %d not found on template %s\n", *version, *template)
		return exitFail
	}

	payload := map[string]any{
		"templateVersionUuid": versionUUID,
		"boardUuid":           *board,
		"targets": []map[string]string{{
			"integrationUuid": *integration,
			"kind":            *kind,
		}},
	}
	if *module != "" {
		payload["moduleUuid"] = *module
	}
	created, err := client.require(context.Background(), http.MethodPost,
		"/api/v2/admin/deployment-templates/"+*template+"/allowlist",
		http.StatusCreated, payload)
	if err != nil {
		// An existing active row for the scope is a 409 conflict; report it as
		// such instead of a generic failure.
		if strings.Contains(string(created.body), "already exists") {
			fmt.Fprintln(stderr, "tplctl: an active allowlist row already exists for this scope (revoke it first)")
			return exitFail
		}
		fmt.Fprintf(stderr, "tplctl: create allowlist: %v\n", err)
		return exitFail
	}
	fmt.Fprintf(stdout, "allowlist created: template %s v%d -> board %s (module %s) via %s\n",
		*template, *version, *board, orNone(*module), *integration)
	return exitOK
}

func orNone(value string) string {
	if value == "" {
		return "(whole board)"
	}
	return value
}

// cmdServerTaskInstance creates an INSTANCE task bound to an approved version.
func cmdServerTaskInstance(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("task-instance", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	board := fs.String("board", "", "board UUID")
	module := fs.String("module", "", "TASKS module UUID")
	template := fs.String("template", "", "template UUID")
	version := fs.Int("version", 0, "approved version number")
	title := fs.String("title", "Instance task", "task title")
	points := fs.Int("points", 10, "task points")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	if *board == "" || *module == "" || *template == "" || *version == 0 {
		fmt.Fprintln(stderr, "tplctl task-instance: --board, --module, --template and --version are required")
		return exitUsage
	}

	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)

	task := map[string]any{
		"title":    *title,
		"type":     "INSTANCE",
		"category": "instance",
		"points":   *points,
		"visible":  true,
		"submission": map[string]any{
			"mode":    "TEXT",
			"checker": "MANUAL",
			"text":    map[string]any{"required": true, "minLength": 1, "maxLength": 1000},
		},
		"instance": map[string]any{
			"enabled":                true,
			"deploymentTemplateUuid": *template,
			"templateVersion":        *version,
		},
	}
	created, err := client.require(context.Background(), http.MethodPost,
		"/api/v2/admin/boards/"+*board+"/modules/"+*module+"/tasks",
		http.StatusCreated, task)
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: create instance task: %v\n", err)
		return exitFail
	}
	var body struct {
		UUID string `json:"uuid"`
	}
	if err := decodeJSON(created, &body); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	fmt.Fprintf(stdout, "instance task %s created (template %s v%d)\n", body.UUID, *template, *version)
	return exitOK
}

// cmdServerPentestBind binds an approved version to a PENTEST module config.
func cmdServerPentestBind(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("pentest-bind", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	board := fs.String("board", "", "board UUID")
	module := fs.String("module", "", "PENTEST module UUID")
	template := fs.String("template", "", "template UUID")
	version := fs.Int("version", 0, "approved version number")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	if *board == "" || *module == "" || *template == "" || *version == 0 {
		fmt.Fprintln(stderr, "tplctl pentest-bind: --board, --module, --template and --version are required")
		return exitUsage
	}

	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)

	_, err = client.require(context.Background(), http.MethodPut,
		"/api/v2/admin/boards/"+*board+"/modules/"+*module+"/pentest/config",
		http.StatusOK, map[string]any{
			"deploymentTemplateUuid": *template,
			"templateVersion":        *version,
			"resetEnabled":           true,
			"maxResets":              3,
		})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: bind pentest module: %v\n", err)
		return exitFail
	}
	fmt.Fprintf(stdout, "pentest module %s bound to template %s v%d\n", *module, *template, *version)
	return exitOK
}

// cmdServerBoard creates a board and/or module for testing.
func cmdServerBoard(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("board", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	slug := fs.String("slug", "", "board slug")
	name := fs.String("name", "", "board name")
	moduleName := fs.String("module", "", "also create a module with this name")
	moduleType := fs.String("module-type", "TASKS", "module type: TASKS or PENTEST")
	allowed := fs.String("allowed", "FLAG", "allowed task types, comma separated (TASKS modules)")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	if *slug == "" || *name == "" {
		fmt.Fprintln(stderr, "tplctl board: --slug and --name are required")
		return exitUsage
	}

	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)

	created, err := client.require(context.Background(), http.MethodPost,
		"/api/v2/admin/boards", http.StatusCreated, map[string]any{
			"slug":              *slug,
			"name":              *name,
			"description":       "tplctl test board",
			"participationMode": "INDIVIDUAL",
			"registrationMode":  "OPEN",
			"visibility":        "PRIVATE",
			"rating":            map[string]any{"visibility": "PUBLIC"},
		})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: create board: %v\n", err)
		return exitFail
	}
	var boardBody struct {
		UUID string `json:"uuid"`
	}
	if err := decodeJSON(created, &boardBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}

	moduleUUID := ""
	if *moduleName != "" {
		allowedTypes := strings.Split(*allowed, ",")
		for index := range allowedTypes {
			allowedTypes[index] = strings.TrimSpace(allowedTypes[index])
		}
		modulePayload := map[string]any{
			"name":    *moduleName,
			"type":    *moduleType,
			"enabled": true,
		}
		if *moduleType == "TASKS" {
			modulePayload["allowedTaskTypes"] = allowedTypes
		}
		moduleCreated, moduleErr := client.require(context.Background(), http.MethodPost,
			"/api/v2/admin/boards/"+boardBody.UUID+"/modules",
			http.StatusCreated, modulePayload)
		if moduleErr != nil {
			fmt.Fprintf(stderr, "tplctl: create module: %v\n", moduleErr)
			return exitFail
		}
		var moduleBody struct {
			UUID string `json:"uuid"`
		}
		if err := decodeJSON(moduleCreated, &moduleBody); err != nil {
			fmt.Fprintf(stderr, "tplctl: %v\n", err)
			return exitFail
		}
		moduleUUID = moduleBody.UUID
	}

	fmt.Fprintf(stdout, "board %s\n", boardBody.UUID)
	if moduleUUID != "" {
		fmt.Fprintf(stdout, "module %s\n", moduleUUID)
	}
	if *moduleType == "TASKS" && moduleUUID != "" {
		fmt.Fprintf(stdout, "next: tplctl allowlist --board %s --module %s ...\n",
			boardBody.UUID, moduleUUID)
	} else if *moduleType == "PENTEST" && moduleUUID != "" {
		fmt.Fprintf(stdout, "next: tplctl pentest-bind --board %s --module %s ...\n",
			boardBody.UUID, moduleUUID)
	}
	return exitOK
}

// cmdServerBoardPublish publishes a board.
func cmdServerBoardPublish(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("board-publish", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	board := fs.String("board", "", "board UUID")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	if *board == "" {
		fmt.Fprintln(stderr, "tplctl board-publish: --board is required")
		return exitUsage
	}
	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)
	if _, err := client.require(context.Background(), http.MethodPost,
		"/api/v2/admin/boards/"+*board+"/actions",
		http.StatusOK, map[string]string{"action": "PUBLISH"}); err != nil {
		fmt.Fprintf(stderr, "tplctl: publish board: %v\n", err)
		return exitFail
	}
	fmt.Fprintf(stdout, "board %s published\n", *board)
	return exitOK
}

// cmdServerInstance starts (or destroys/resets) the caller's instance for a
// task, optionally waiting until it reaches a terminal/running state.
func cmdServerInstance(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("instance", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	board := fs.String("board", "", "board UUID")
	module := fs.String("module", "", "module UUID")
	task := fs.String("task", "", "task UUID")
	action := fs.String("action", "start", "start | destroy | reset")
	wait := fs.Bool("wait", true, "poll until RUNNING (start) or completed (destroy/reset)")
	timeoutSeconds := fs.Int("timeout", 180, "wait timeout in seconds")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	if *board == "" || *module == "" || *task == "" {
		fmt.Fprintln(stderr, "tplctl instance: --board, --module and --task are required")
		return exitUsage
	}
	switch *action {
	case "start", "destroy", "reset":
	default:
		fmt.Fprintf(stderr, "tplctl instance: --action must be start, destroy or reset\n")
		return exitUsage
	}

	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)
	ctx := context.Background()
	basePath := fmt.Sprintf("/api/v2/boards/%s/modules/%s/tasks/%s/instance", *board, *module, *task)

	switch *action {
	case "start":
		started, err := client.require(ctx, http.MethodPost, basePath,
			http.StatusCreated, nil)
		_ = started
		if err != nil {
			// 409 with an existing live instance is fine for a test run: read it.
			if !strings.Contains(err.Error(), "409") {
				fmt.Fprintf(stderr, "tplctl: start instance: %v\n", err)
				return exitFail
			}
		}
	case "destroy", "reset":
		actionPath := basePath + "/actions"
		payload := map[string]string{"action": strings.ToUpper(*action)}
		if _, err := client.require(ctx, http.MethodPost, actionPath,
			http.StatusAccepted, payload); err != nil {
			fmt.Fprintf(stderr, "tplctl: %s instance: %v\n", *action, err)
			return exitFail
		}
		if !*wait {
			fmt.Fprintf(stdout, "%s queued\n", *action)
			return exitOK
		}
	}

	if !*wait && *action == "start" {
		fmt.Fprintln(stdout, "instance requested (no --wait): poll GET "+basePath)
		return exitOK
	}

	deadline := time.Now().Add(time.Duration(*timeoutSeconds) * time.Second)
	var lastStatus string
	var lastEndpoints any
	for time.Now().Before(deadline) {
		state, err := client.require(ctx, http.MethodGet, basePath, http.StatusOK, nil)
		if err != nil {
			fmt.Fprintf(stderr, "tplctl: poll instance: %v\n", err)
			return exitFail
		}
		var body struct {
			Status    string `json:"status"`
			Endpoints []struct {
				Key   string `json:"key"`
				Type  string `json:"type"`
				Host  string `json:"host"`
				Port  int    `json:"port"`
				URL   string `json:"url"`
				State string `json:"state"`
			} `json:"endpoints"`
		}
		if err := decodeJSON(state, &body); err != nil {
			fmt.Fprintf(stderr, "tplctl: %v\n", err)
			return exitFail
		}
		lastStatus = body.Status
		lastEndpoints = body.Endpoints
		switch body.Status {
		case "RUNNING":
			fmt.Fprintf(stdout, "instance RUNNING\n")
			for _, endpoint := range body.Endpoints {
				fmt.Fprintf(stdout, "  endpoint %s %s %s:%d\n",
					endpoint.Key, endpoint.Type, endpoint.Host, endpoint.Port)
			}
			return exitOK
		case "ERROR", "EXPIRED":
			fmt.Fprintf(stdout, "instance %s\n", body.Status)
			return exitFail
		}
		time.Sleep(3 * time.Second)
	}
	fmt.Fprintf(stdout, "instance still %s after %ds\n", lastStatus, *timeoutSeconds)
	fmt.Fprintf(stdout, "endpoints: %v\n", lastEndpoints)
	return exitFail
}

// cmdServerVerify chains the whole deployment flow for one manifest against
// a live backend: board + TASKS module, publish, allowlist, task, publish
// board, start, wait for RUNNING, print endpoints, destroy.
func cmdServerVerify(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("verify", flag.ContinueOnError)
	var cfg apiConfig
	bindAPIFlags(fs, &cfg)
	integration := fs.String("integration", "", "compute integration UUID (target)")
	keep := fs.Bool("keep", false, "leave the instance RUNNING at the end")
	if err := fs.Parse(args); err != nil {
		return exitUsage
	}
	if *integration == "" {
		fmt.Fprintln(stderr, "tplctl verify: --integration is required (compute integration UUID)")
		return exitUsage
	}
	positionals := fs.Args()
	if len(positionals) != 1 {
		fmt.Fprintln(stderr, "tplctl verify: exactly one manifest path is required")
		return exitUsage
	}

	token, err := cfg.resolveToken()
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	client := newAPIClient(cfg.base, token)
	ctx := context.Background()

	raw, err := os.ReadFile(positionals[0])
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	// Parse locally first so a broken manifest fails before any server write.
	template, findings := deployment.ParseManifest(raw)
	if template == nil {
		printFindings(stdout, findings)
		return exitFail
	}
	for _, finding := range findings {
		if finding.Severity == deployment.SeverityError {
			printFindings(stdout, findings)
			return exitFail
		}
	}

	// The instance lane is participant-scoped; capture the admin's UUID so the
	// verify flow can add them as a board participant.
	meResponse, err := client.require(ctx, http.MethodGet, "/api/v2/me", http.StatusOK, nil)
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: /me: %v\n", err)
		return exitFail
	}
	var meBody struct {
		UUID string `json:"uuid"`
	}
	if err := decodeJSON(meResponse, &meBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	adminUUID := meBody.UUID

	suffix := randomHex(4)
	fmt.Printf("[1/8] board + module\n")
	boardCreated, err := client.require(ctx, http.MethodPost, "/api/v2/admin/boards",
		http.StatusCreated, map[string]any{
			"slug":              "tplctl-" + suffix,
			"name":              "tplctl verify " + suffix,
			"participationMode": "INDIVIDUAL",
			"registrationMode":  "OPEN",
			"visibility":        "PRIVATE",
			"rating":            map[string]any{"visibility": "PUBLIC"},
		})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: create board: %v\n", err)
		return exitFail
	}
	var boardBody struct {
		UUID string `json:"uuid"`
	}
	if err := decodeJSON(boardCreated, &boardBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	moduleCreated, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/boards/"+boardBody.UUID+"/modules", http.StatusCreated,
		map[string]any{"name": "tplctl module", "type": "TASKS",
			"allowedTaskTypes": []string{"INSTANCE"}, "enabled": true})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: create module: %v\n", err)
		return exitFail
	}
	var moduleBody struct {
		UUID string `json:"uuid"`
	}
	if err := decodeJSON(moduleCreated, &moduleBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	// The instance lane is participant-scoped: add the admin as a board
	// participant so the start call authorizes.
	if _, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/boards/"+boardBody.UUID+"/participants",
		http.StatusCreated, map[string]any{"userUuid": adminUUID}); err != nil {
		fmt.Fprintf(stderr, "tplctl: add admin as participant: %v\n", err)
		return exitFail
	}

	fmt.Printf("[2/8] publish template\n")
	files, err := readFilesDir(*filesDirFlag)
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	wireFiles := make([]tplFile, 0, len(files))
	for path, content := range files {
		wireFiles = append(wireFiles, tplFile{
			Path:          path,
			ContentBase64: base64.StdEncoding.EncodeToString(content),
		})
	}
	// The manifest slug must be unique repo-wide; suffix it per verify run.
	manifestText := strings.Replace(string(raw),
		"  slug: my-lab", "  slug: my-lab-"+suffix, 1)
	created, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/deployment-templates", http.StatusCreated,
		map[string]any{"manifestYaml": manifestText, "files": wireFiles})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: create template: %v\n", err)
		return exitFail
	}
	var templateBody struct {
		UUID string `json:"uuid"`
	}
	if err := decodeJSON(created, &templateBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	published, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/deployment-templates/"+templateBody.UUID+"/publish",
		http.StatusCreated, map[string]string{"versionNote": "tplctl verify"})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: publish: %v\n", err)
		return exitFail
	}
	var versionBody struct {
		Version int `json:"version"`
	}
	if err := decodeJSON(published, &versionBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}

	fmt.Printf("[3/8] allowlist v%d for board/module\n", versionBody.Version)
	versionsResponse, err := client.require(ctx, http.MethodGet,
		"/api/v2/admin/deployment-templates/"+templateBody.UUID+"/versions?limit=100&offset=0",
		http.StatusOK, nil)
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: list versions: %v\n", err)
		return exitFail
	}
	var versionsBody struct {
		Items []struct {
			UUID    string `json:"uuid"`
			Version int    `json:"version"`
		} `json:"items"`
	}
	if err := decodeJSON(versionsResponse, &versionsBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}
	versionUUID := ""
	for _, item := range versionsBody.Items {
		if item.Version == versionBody.Version {
			versionUUID = item.UUID
		}
	}
	if _, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/deployment-templates/"+templateBody.UUID+"/allowlist",
		http.StatusCreated, map[string]any{
			"templateVersionUuid": versionUUID,
			"boardUuid":           boardBody.UUID,
			"moduleUuid":          moduleBody.UUID,
			"targets": []map[string]string{{
				"integrationUuid": *integration, "kind": "CONTAINER"}}}); err != nil {
		fmt.Fprintf(stderr, "tplctl: allowlist: %v\n", err)
		return exitFail
	}

	fmt.Printf("[4/8] create INSTANCE task\n")
	taskCreated, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/boards/"+boardBody.UUID+"/modules/"+moduleBody.UUID+"/tasks",
		http.StatusCreated, map[string]any{
			"title": "tplctl verify task", "type": "INSTANCE", "category": "verify",
			"description": "tplctl end-to-end verification instance",
			"points":      10, "visible": true,
			"submission": map[string]any{"mode": "TEXT", "checker": "MANUAL",
				"text": map[string]any{"required": true, "minLength": 1, "maxLength": 1000}},
			"instance": map[string]any{"enabled": true,
				"deploymentTemplateUuid": templateBody.UUID,
				"templateVersion":        versionBody.Version},
		})
	if err != nil {
		fmt.Fprintf(stderr, "tplctl: create task: %v\n", err)
		return exitFail
	}
	var taskBody struct {
		UUID string `json:"uuid"`
	}
	if err := decodeJSON(taskCreated, &taskBody); err != nil {
		fmt.Fprintf(stderr, "tplctl: %v\n", err)
		return exitFail
	}

	fmt.Printf("[5/8] publish board\n")
	if _, err := client.require(ctx, http.MethodPost,
		"/api/v2/admin/boards/"+boardBody.UUID+"/actions", http.StatusOK,
		map[string]string{"action": "PUBLISH"}); err != nil {
		fmt.Fprintf(stderr, "tplctl: publish board: %v\n", err)
		return exitFail
	}

	fmt.Printf("[6/8] start instance (admin as subject)\n")
	instancePath := fmt.Sprintf("/api/v2/boards/%s/modules/%s/tasks/%s/instance",
		boardBody.UUID, moduleBody.UUID, taskBody.UUID)
	// Start answers 202 Accepted (PROVISIONING); follow the GET for the
	// terminal state.
	if _, err := client.require(ctx, http.MethodPost, instancePath,
		http.StatusAccepted, nil); err != nil {
		fmt.Fprintf(stderr, "tplctl: start instance: %v\n", err)
		return exitFail
	}

	fmt.Printf("[7/8] wait for RUNNING\n")
	deadline := time.Now().Add(180 * time.Second)
	var endpoints []struct {
		Key  string `json:"key"`
		Type string `json:"type"`
		Host string `json:"host"`
		Port int    `json:"port"`
	}
	status := ""
	for time.Now().Before(deadline) {
		state, err := client.require(ctx, http.MethodGet, instancePath, http.StatusOK, nil)
		if err != nil {
			fmt.Fprintf(stderr, "tplctl: poll: %v\n", err)
			return exitFail
		}
		var body struct {
			Status    string `json:"status"`
			Endpoints []struct {
				Key  string `json:"key"`
				Type string `json:"type"`
				Host string `json:"host"`
				Port int    `json:"port"`
			} `json:"endpoints"`
		}
		if err := decodeJSON(state, &body); err != nil {
			fmt.Fprintf(stderr, "tplctl: %v\n", err)
			return exitFail
		}
		status = body.Status
		endpoints = body.Endpoints
		if status == "RUNNING" || status == "ERROR" {
			break
		}
		time.Sleep(3 * time.Second)
	}
	if status != "RUNNING" {
		fmt.Fprintf(stderr, "tplctl: instance ended %s (want RUNNING)\n", status)
		return exitFail
	}
	fmt.Printf("      instance RUNNING\n")
	for _, endpoint := range endpoints {
		fmt.Printf("      endpoint %s %s %s:%d\n", endpoint.Key, endpoint.Type, endpoint.Host, endpoint.Port)
	}

	fmt.Printf("[8/8] cleanup\n")
	if !*keep {
		if _, err := client.require(ctx, http.MethodPost, instancePath+"/actions",
			http.StatusAccepted, map[string]string{"action": "DESTROY"}); err != nil {
			fmt.Fprintf(stderr, "tplctl: destroy: %v\n", err)
			return exitFail
		}
		fmt.Printf("      destroy queued\n")
	} else {
		fmt.Printf("      --keep: instance left RUNNING\n")
	}

	fmt.Fprintf(stdout, "verify OK: board %s module %s template %s v%d task %s\n",
		boardBody.UUID, moduleBody.UUID, templateBody.UUID, versionBody.Version, taskBody.UUID)
	return exitOK
}
