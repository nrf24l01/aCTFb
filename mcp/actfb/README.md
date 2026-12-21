# actfb MCP server

[Model Context Protocol](https://modelcontextprotocol.io/) server exposing
aCTFb admin/lab operations as 16 tools over stdio. TypeScript, runs on
[Bun](https://bun.sh).

OpenCode users get this automatically: the repo ships a project-level config
(`.opencode/opencode.json`) plus a credential wrapper (`run-mcp.sh`) that
resolves `ACTFB_TOKEN` or `ACTFB_USERNAME`/`ACTFB_PASSWORD` from the
environment (optional file fallbacks, never committed secrets).

## Credentials

`ACTFB_TOKEN` is the intended credential for agents: an admin-created API
token (created per user in the admin UI with scoped permission grants).
`ACTFB_USERNAME`/`ACTFB_PASSWORD` remain supported for local bootstrap.

## Task creation

`actfb_task_create` creates all four task types: `FLAG` (requires
`acceptedAnswers`), `MANUAL` (reviewer-checked, no flags), `INSTANCE`
(template UUID + published version; requires `deployment_templates.use`),
and `EXTENSION` (requires `extensionKey` + `checkerKey`, the latter
defaulting to `extensionKey`, and an installed provider — backend 422
is honest failure and findings surface verbatim).

```sh
bun install
ACTFB_BASE_URL=http://127.0.0.1:8080 \
ACTFB_USERNAME=admin ACTFB_PASSWORD=... \
bun run src/index.ts
```

Tools include `actfb_task_create` (FLAG/MANUAL/INSTANCE/EXTENSION) and
`actfb_task_attach` / `actfb_task_attachments_list` (presigned upload
pipeline: presign → PUT → complete → poll scanner verdict).

Tool catalog, registration notes, and the smoke-test command are documented in
[`.opencode/skills/actfb-mcp/SKILL.md`](../../.opencode/skills/actfb-mcp/SKILL.md).
Platform concepts: `docs/instances.md`, `docs/production.md`.
