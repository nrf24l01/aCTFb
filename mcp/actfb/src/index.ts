// actfb MCP server — exposes aCTFb admin/lab operations as MCP tools over
// stdio. Configuration via environment:
//
//   ACTFB_BASE_URL    backend base URL   (default http://127.0.0.1:8080)
//   ACTFB_TOKEN       admin bearer token (or username/password below)
//   ACTFB_USERNAME    admin username
//   ACTFB_PASSWORD    admin password
//
// The server never stores credentials beyond the process lifetime and only
// talks to the configured backend over HTTP.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import { ActfbClient } from "./api"
import { fail, tools } from "./tools"

const base = process.env.ACTFB_BASE_URL ?? "http://127.0.0.1:8080"
const client = new ActfbClient({
  base,
  token: process.env.ACTFB_TOKEN || undefined,
  username: process.env.ACTFB_USERNAME || undefined,
  password: process.env.ACTFB_PASSWORD || undefined,
})

const server = new McpServer(
  { name: "actfb", version: "0.1.0" },
  {
    instructions:
      "aCTFb platform operations: create boards/modules, publish and allowlist " +
      "deployment templates, bind INSTANCE tasks or pentest modules, start and " +
      "observe participant instances, submit pentest flags. Prefer actfb_health " +
      "first. Mutating tools are idempotency-keyed; failures carry the backend " +
      "status and body verbatim.",
  },
)

// The MCP SDK requires one registration per tool with a zod schema. Build
// schemas dynamically from the catalog: each tool declares a JSON schema, so
// we register with z.literal-free passthrough objects.
for (const tool of tools) {
  // Convert the JSON schema into a zod object schema of `any` fields — the
  // backend validates every payload anyway, so double validation adds noise.
  const shape: Record<string, any> = {}
  const properties = (tool.schema.properties ?? {}) as Record<string, any>
  for (const [key, spec] of Object.entries(properties)) {
    let field: any = z.any()
    if (spec.type === "string") field = z.string()
    if (spec.type === "number") field = z.number()
    if (spec.type === "boolean") field = z.boolean()
    if (spec.type === "array" && spec.items?.type === "string") {
      field = z.array(z.string())
    }
    if (spec.description) field = field.describe(spec.description)
    if (!(tool.schema.required ?? []).includes(key)) {
      field = field.optional()
    }
    shape[key] = field
  }
  server.tool(tool.name, tool.description, shape, async (input) => {
    try {
      return await tool.run(client, input)
    } catch (error) {
      return fail(error)
    }
  })
}

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
  // Keep the process alive; stdio transport handles the loop.
}

main().catch((error) => {
  console.error("actfb mcp fatal:", error)
  process.exit(1)
})
