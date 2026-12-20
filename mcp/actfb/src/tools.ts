// Tool catalog for the aCTFb MCP server. Every tool returns structured JSON;
// failures carry the backend status + body so the agent can react precisely.
import type { ActfbClient } from "./api"

export interface ToolOutput {
  content: Array<{ type: "text"; text: string }>
  isError?: boolean
}

export function text(result: unknown, isError = false): ToolOutput {
  return {
    content: [{ type: "text", text: typeof result === "string" ? result : JSON.stringify(result, null, 2) }],
    isError,
  }
}

export function ok(result: unknown): ToolOutput {
  return text(result, false)
}

export function fail(error: unknown): ToolOutput {
  const message = error instanceof Error ? error.message : String(error)
  return text({ error: message }, true)
}

export interface ToolSpec {
  name: string
  description: string
  schema: Record<string, any>
  run: (client: ActfbClient, input: any) => Promise<ToolOutput>
}

function asRecord(value: unknown): Record<string, any> {
  return (value ?? {}) as Record<string, any>
}

export const tools: ToolSpec[] = [
  {
    name: "actfb_health",
    description:
      "Check backend liveness (/health) and who the current credentials belong to (/me). Use first to verify connectivity.",
    schema: { type: "object", properties: {}, additionalProperties: false },
    async run(client) {
      const health = await client.request("GET", "/health")
      const me = await client.request("GET", "/api/v2/me")
      return ok({
        health: health.status === 200 ? "ok" : `HTTP ${health.status}`,
        me: me.status === 200 ? me.body : { status: me.status },
      })
    },
  },
  {
    name: "actfb_board_create",
    description:
      "Create a test board, optionally with a module. Returns board UUID (and module UUID). The caller is added as participant so instance starts authorize.",
    schema: {
      type: "object",
      required: ["slug", "name"],
      properties: {
        slug: { type: "string", description: "board slug, lowercase-dash" },
        name: { type: "string" },
        moduleName: { type: "string", description: "also create this module" },
        moduleType: {
          type: "string",
          enum: ["TASKS", "PENTEST"],
          description: "module format (default TASKS)",
        },
        allowedTaskTypes: {
          type: "array",
          items: { type: "string", enum: ["FLAG", "MANUAL", "INSTANCE", "EXTENSION"] },
          description: "TASKS modules only",
        },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const board = await client.require("POST", "/api/v2/admin/boards", 201, {
        slug: i.slug,
        name: i.name,
        description: "created via actfb MCP",
        participationMode: "INDIVIDUAL",
        registrationMode: "OPEN",
        visibility: "PRIVATE",
        rating: { visibility: "PUBLIC" },
      })
      let moduleUuid: string | undefined
      if (i.moduleName) {
        const moduleType = (i.moduleType as string) ?? "TASKS"
        const payload: Record<string, unknown> = {
          name: i.moduleName,
          type: moduleType,
          enabled: true,
        }
        if (moduleType === "TASKS") {
          payload.allowedTaskTypes = (i.allowedTaskTypes as string[]) ?? ["FLAG"]
        }
        const module = await client.require(
          "POST",
          `/api/v2/admin/boards/${board.body.uuid}/modules`,
          201,
          payload,
        )
        moduleUuid = module.body.uuid
      }
      await client.joinBoardAsAdmin(board.body.uuid)
      return ok({ boardUuid: board.body.uuid, moduleUuid })
    },
  },
  {
    name: "actfb_board_publish",
    description: "Publish a board (PUBLISH action). Publish requires at least one enabled module with a valid task.",
    schema: {
      type: "object",
      required: ["board"],
      properties: { board: { type: "string", description: "board UUID" } },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      await client.require(
        "POST",
        `/api/v2/admin/boards/${i.board}/actions`,
        200,
        { action: "PUBLISH" },
      )
      return ok({ board: i.board, status: "ACTIVE" })
    },
  },
  {
    name: "actfb_join_code",
    description: "Generate/reveal the board join code (shown once, stored hashed).",
    schema: {
      type: "object",
      required: ["board"],
      properties: { board: { type: "string" } },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const result = await client.require(
        "POST",
        `/api/v2/admin/boards/${i.board}/join-code`,
        201,
        {},
      )
      return ok({ code: result.body.code })
    },
  },
  {
    name: "actfb_template_publish",
    description:
      "Create (or update) a deployment template draft from a manifest and publish an immutable version. Returns template UUID + version number. Server runs the full platform validator; 422 responses carry findings.",
    schema: {
      type: "object",
      required: ["manifestYaml"],
      properties: {
        manifestYaml: { type: "string", description: "full manifest YAML text" },
        template: {
          type: "string",
          description: "existing template UUID to update (otherwise creates)",
        },
        note: { type: "string", description: "immutable version note" },
        files: {
          type: "array",
          description: "package files the manifest references",
          items: {
            type: "object",
            required: ["path", "content"],
            properties: {
              path: { type: "string" },
              content: { type: "string", description: "plain text content" },
            },
          },
        },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const wireFiles = ((i.files as any[]) ?? []).map((f) => ({
        path: f.path,
        contentBase64: Buffer.from(f.content, "utf8").toString("base64"),
      }))
      const draft = { manifestYaml: i.manifestYaml, files: wireFiles }
      let templateUuid: string
      if (i.template) {
        templateUuid = i.template as string
        await client.require(
          "PUT",
          `/api/v2/admin/deployment-templates/${templateUuid}/draft`,
          200,
          draft,
        )
      } else {
        const created = await client.require(
          "POST",
          "/api/v2/admin/deployment-templates",
          201,
          draft,
        )
        templateUuid = created.body.uuid
      }
      const published = await client.require(
        "POST",
        `/api/v2/admin/deployment-templates/${templateUuid}/publish`,
        201,
        { versionNote: (i.note as string) ?? "published via actfb MCP" },
      )
      return ok({
        templateUuid,
        version: published.body.version,
        digest: published.body.digest,
      })
    },
  },
  {
    name: "actfb_template_versions",
    description: "List published versions of a template (uuid, version, digest).",
    schema: {
      type: "object",
      required: ["template"],
      properties: { template: { type: "string" } },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const result = await client.require(
        "GET",
        `/api/v2/admin/deployment-templates/${i.template}/versions?limit=100&offset=0`,
        200,
      )
      return ok(result.body)
    },
  },
  {
    name: "actfb_integrations_list",
    description: "List compute/Git integrations (uuid, name, type, kind, driver).",
    schema: { type: "object", properties: {}, additionalProperties: false },
    async run(client) {
      const result = await client.require(
        "GET",
        "/api/v2/admin/integrations?limit=100&offset=0",
        200,
      )
      const items = (result.body.items ?? []).map((item: any) => ({
        uuid: item.uuid,
        name: item.name,
        type: item.type,
        kind: item.kind,
        driver: item.driver,
        status: item.status,
      }))
      return ok(items)
    },
  },
  {
    name: "actfb_allowlist",
    description:
      "Approve an exact published template version for a board (optionally module) scope via a compute integration. Required before an INSTANCE task or pentest binding can start.",
    schema: {
      type: "object",
      required: ["template", "version", "board", "integration"],
      properties: {
        template: { type: "string", description: "template UUID" },
        version: { type: "number", description: "published version number" },
        board: { type: "string", description: "board UUID" },
        module: { type: "string", description: "module UUID (optional)" },
        integration: { type: "string", description: "compute integration UUID" },
        kind: { type: "string", enum: ["CONTAINER", "VM"] },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const versions = await client.require(
        "GET",
        `/api/v2/admin/deployment-templates/${i.template}/versions?limit=100&offset=0`,
        200,
      )
      const match = (versions.body.items ?? []).find(
        (item: any) => item.version === i.version,
      )
      if (!match) {
        return text(
          { error: `version ${i.version} not found on template ${i.template}` },
          true,
        )
      }
      const payload: Record<string, unknown> = {
        templateVersionUuid: match.uuid,
        boardUuid: i.board,
        targets: [{ integrationUuid: i.integration, kind: i.kind ?? "CONTAINER" }],
      }
      if (i.module) payload.moduleUuid = i.module
      const created = await client.require(
        "POST",
        `/api/v2/admin/deployment-templates/${i.template}/allowlist`,
        201,
        payload,
      )
      return ok({ allowlistUuid: created.body.uuid ?? null, versionUuid: match.uuid })
    },
  },
  {
    name: "actfb_task_instance_create",
    description:
      "Create an INSTANCE task in a TASKS module, bound to an approved template version.",
    schema: {
      type: "object",
      required: ["board", "module", "template", "version"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
        template: { type: "string" },
        version: { type: "number" },
        title: { type: "string" },
        points: { type: "number" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const created = await client.require(
        "POST",
        `/api/v2/admin/boards/${i.board}/modules/${i.module}/tasks`,
        201,
        {
          title: i.title ?? "Instance task",
          type: "INSTANCE",
          category: "instance",
          description: "created via actfb MCP",
          points: i.points ?? 10,
          visible: true,
          submission: {
            mode: "TEXT",
            checker: "MANUAL",
            text: { required: true, minLength: 1, maxLength: 1000 },
          },
          instance: {
            enabled: true,
            deploymentTemplateUuid: i.template,
            templateVersion: i.version,
          },
        },
      )
      return ok({ taskUuid: created.body.uuid })
    },
  },
  {
    name: "actfb_pentest_bind",
    description:
      "Bind an approved template version to a PENTEST module config (each participant gets their own environment).",
    schema: {
      type: "object",
      required: ["board", "module", "template", "version"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
        template: { type: "string" },
        version: { type: "number" },
        maxResets: { type: "number" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      await client.require(
        "PUT",
        `/api/v2/admin/boards/${i.board}/modules/${i.module}/pentest/config`,
        200,
        {
          deploymentTemplateUuid: i.template,
          templateVersion: i.version,
          resetEnabled: true,
          maxResets: i.maxResets ?? 3,
        },
      )
      return ok({ bound: true, board: i.board, module: i.module })
    },
  },
  {
    name: "actfb_instance_start",
    description:
      "Start the caller's instance for a task (202 PROVISIONING). Follow with actfb_instance_wait_running.",
    schema: {
      type: "object",
      required: ["board", "module", "task"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
        task: { type: "string" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const result = await client.require(
        "POST",
        `/api/v2/boards/${i.board}/modules/${i.module}/tasks/${i.task}/instance`,
        202,
        {},
      )
      return ok({ uuid: result.body.uuid, status: result.body.status })
    },
  },
  {
    name: "actfb_instance_status",
    description:
      "Read the caller's instance status and endpoints for a task.",
    schema: {
      type: "object",
      required: ["board", "module", "task"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
        task: { type: "string" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const result = await client.require(
        "GET",
        `/api/v2/boards/${i.board}/modules/${i.module}/tasks/${i.task}/instance`,
        200,
      )
      return ok({
        uuid: result.body.uuid,
        status: result.body.status,
        remainingSeconds: result.body.remainingSeconds,
        endpoints: result.body.nodes?.flatMap((node: any) =>
          (node.endpoints ?? []).map((e: any) => ({
            key: e.key,
            type: e.type,
            host: e.host,
            port: e.port,
            exposure: e.exposure,
          })),
        ),
      })
    },
  },
  {
    name: "actfb_instance_wait_running",
    description:
      "Poll the instance until RUNNING (or ERROR/EXPIRED) or the timeout. Returns final status + endpoints.",
    schema: {
      type: "object",
      required: ["board", "module", "task"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
        task: { type: "string" },
        timeoutSeconds: { type: "number", description: "default 180" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const timeoutMs = (Number(i.timeoutSeconds) || 180) * 1000
      const deadline = Date.now() + timeoutMs
      let last: any = null
      while (Date.now() < deadline) {
        const result = await client.request(
          "GET",
          `/api/v2/boards/${i.board}/modules/${i.module}/tasks/${i.task}/instance`,
        )
        if (result.status === 200) {
          last = result.body
          if (["RUNNING", "ERROR", "EXPIRED"].includes(last.status)) break
        } else if (result.status === 404) {
          // not created yet / destroyed — keep polling until deadline
        } else {
          return text({ error: `HTTP ${result.status}`, body: result.body }, true)
        }
        await new Promise((resolve) => setTimeout(resolve, 3000))
      }
      const isDone = last?.status === "RUNNING"
      return text(
        {
          status: last?.status ?? "unknown",
          uuid: last?.uuid,
          endpoints: last?.nodes?.flatMap((node: any) =>
            (node.endpoints ?? []).map((e: any) => ({
              key: e.key,
              host: e.host,
              port: e.port,
              exposure: e.exposure,
            })),
          ),
        },
        !isDone,
      )
    },
  },
  {
    name: "actfb_instance_destroy",
    description: "Queue DESTROY for the caller's instance.",
    schema: {
      type: "object",
      required: ["board", "module", "task"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
        task: { type: "string" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      await client.require(
        "POST",
        `/api/v2/boards/${i.board}/modules/${i.module}/tasks/${i.task}/instance/actions`,
        202,
        { action: "DESTROY" },
      )
      return ok({ destroy: "queued" })
    },
  },
  {
    name: "actfb_pentest_flag_submit",
    description:
      "Submit a recovered stage flag for a pentest module (idempotent; wrong flags are generic 422s).",
    schema: {
      type: "object",
      required: ["board", "module", "flag"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
        flag: { type: "string" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const result = await client.request(
        "POST",
        `/api/v2/boards/${i.board}/modules/${i.module}/pentest/flags`,
        { flag: i.flag },
      )
      if (result.status !== 200) {
        return text(
          { status: result.status, ...(typeof result.body === "object" ? result.body : {}) },
          true,
        )
      }
      return ok(result.body)
    },
  },
  {
    name: "actfb_pentest_progress",
    description: "Read the caller's pentest stage progress for a module.",
    schema: {
      type: "object",
      required: ["board", "module"],
      properties: {
        board: { type: "string" },
        module: { type: "string" },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const result = await client.require(
        "GET",
        `/api/v2/boards/${i.board}/modules/${i.module}/pentest/progress`,
        200,
      )
      return ok(result.body)
    },
  },
]
