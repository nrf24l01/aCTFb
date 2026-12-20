# actfb MCP server

[Model Context Protocol](https://modelcontextprotocol.io/) server exposing
aCTFb admin/lab operations as 16 tools over stdio. TypeScript, runs on
[Bun](https://bun.sh).

OpenCode users get this automatically: the repo ships a project-level config
(`.opencode/opencode.json`) plus a credential wrapper (`run-mcp.sh`) that
resolves `ACTFB_TOKEN` or `ACTFB_USERNAME`/`ACTFB_PASSWORD` from the
environment (optional file fallbacks, never committed secrets).

```sh
bun install
ACTFB_BASE_URL=http://127.0.0.1:8080 \
ACTFB_USERNAME=admin ACTFB_PASSWORD=... \
bun run src/index.ts
```

Tool catalog, registration notes, and the smoke-test command are documented in
[`.opencode/skills/actfb-mcp/SKILL.md`](../../.opencode/skills/actfb-mcp/SKILL.md).
Platform concepts: `docs/instances.md`, `docs/production.md`.
