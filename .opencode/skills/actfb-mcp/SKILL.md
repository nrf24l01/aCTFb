---
name: actfb-mcp
description: Set up and use the aCTFb MCP server (mcp/actfb) — 18 admin/lab tools over stdio, env-based credentials, registration in opencode.json, and the live smoke-test flow. Use when the user wants to configure the MCP server, add it to OpenCode, or drive aCTFb through MCP tools.
---

# aCTFb MCP server

Source: `mcp/actfb/` (TypeScript, Bun, `@modelcontextprotocol/sdk`, stdio).
Config comes from environment variables only:

| Var | Meaning |
|---|---|
| `ACTFB_BASE_URL` | backend base URL (default `http://127.0.0.1:8080`) |
| `ACTFB_TOKEN` | admin-created API token (intended credential; skips login) |
| `ACTFB_USERNAME` / `ACTFB_PASSWORD` | admin login (password auto-relogin on 401) |

`ACTFB_TOKEN` is the intended credential for agents: an admin-created API
token (`actfb_...`, created per user in the admin UI with scoped permission
grants). Username/password stays as a local bootstrap fallback.

## Registration

OpenCode picks this up automatically: this repository ships a project-level
config (`.opencode/opencode.json`) that starts the server via
`mcp/actfb/run-mcp.sh`. The wrapper resolves credentials in order:

1. `ACTFB_TOKEN` — fixed bearer token
2. `ACTFB_USERNAME` + `ACTFB_PASSWORD` — exported in the shell
3. `ACTFB_PASSWORD_FILE` — path to a protected password file
4. `~/actfb-deploy/.admin-password` — canonical local deployment

For use **outside** a clone of this repo, register it in global config with
env substitution (never inline secrets):

```json
"actfb": {
  "type": "local",
  "command": ["bash",
    "/home/Technik12345/vscodeprojects/aCTFb/mcp/actfb/run-mcp.sh"],
  "environment": {
    "ACTFB_BASE_URL": "http://127.0.0.1:8080",
    "ACTFB_USERNAME": "{env:ACTFB_USERNAME}",
    "ACTFB_PASSWORD": "{env:ACTFB_PASSWORD}"
  }
}
```

Check state with `opencode mcp list`; tools appear under the `actfb`
namespace (Code Mode: `tools.actfb.<tool_name>`).

## Tools (18)

- **Connectivity**: `actfb_health` (health + whoami — call first).
- **Boards**: `actfb_board_create` (board+module, admin auto-joined as
  participant — required for instance starts), `actfb_board_publish`,
  `actfb_join_code`.
- **Templates**: `actfb_template_publish` (manifest YAML + base64 files →
  immutable version; 422 carries validator findings verbatim),
  `actfb_template_versions`, `actfb_integrations_list`,
  `actfb_allowlist` (exact version × board × module × integration).
- **Tasks**: `actfb_task_create` for all four task types: `FLAG`
  (`acceptedAnswers`), `MANUAL` (reviewer-checked, no flags), `INSTANCE`
  (template + published version; requires `deployment_templates.use`),
  `EXTENSION` (`extensionKey` + `checkerKey`, defaulting to `extensionKey`;
  needs installed provider — backend 422 is honest failure and findings
  surface verbatim).
- **Bindings**: `actfb_pentest_bind` (PENTEST module config).
- **Instances**: `actfb_instance_start` (202 PROVISIONING),
  `actfb_instance_status`, `actfb_instance_wait_running` (polls to
  RUNNING/ERROR/EXPIRED, returns endpoints), `actfb_instance_destroy`.
- **Files**: `actfb_task_attach` (presigned pipeline: presign → PUT →
  complete → poll until ATTACHED/REJECTED), `actfb_task_attachments_list`.
- **Pentest lane**: `actfb_pentest_flag_submit` (wrong flag = generic 422),
  `actfb_pentest_progress`.

## Behavior notes

- Every mutating call carries an auto `Idempotency-Key` (`mcp-<uuid>`).
- Failures return `{error, ...}` with `isError: true` and the backend status +
  body verbatim — surface it, don't paraphrase it.
- `actfb_board_create` joins the calling admin to the board because instance
  starts are participant-scoped (403 otherwise).
- Start answers **202 Accepted**; only `wait_running` confirms RUNNING.

## Smoke test (no OpenCode needed)

```bash
printf '%s\n%s\n' \
 '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke","version":"0"}}}' \
 '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
 | ACTFB_USERNAME=admin ACTFB_PASSWORD=$(cat ~/actfb-deploy/.admin-password) \
   timeout 15 bun run mcp/actfb/src/index.ts
```

Verified live against actfb-prod: tools/list → 18 tools; `actfb_board_create`
→ real board + module UUIDs.
