// Tool catalog for the aCTFb MCP server. Every tool returns structured JSON;
// failures carry the backend status + body so the agent can react precisely.
import { createHash } from "node:crypto"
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


function contentTypeForFilename(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() ?? ""
  const table: Record<string, string> = {
    txt: "text/plain", md: "text/markdown", pdf: "application/pdf",
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
    webp: "image/webp", svg: "image/svg+xml", csv: "text/csv",
    json: "application/json", xml: "application/xml", zip: "application/zip",
    gz: "application/gzip", tar: "application/x-tar",
    mp4: "video/mp4", mp3: "audio/mpeg", wav: "audio/wav",
  }
  return table[ext] ?? "application/octet-stream"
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
    name: "actfb_task_create",
    description:
      "Create a task in a TASKS or EXTENSION module. type=FLAG requires acceptedAnswers; MANUAL is reviewer-checked with no flags; INSTANCE binds a deployment template + published version (requires deployment_templates.use); EXTENSION requires extensionKey and checkerKey (checkerKey defaults to extensionKey) plus an installed provider (backend 422 findings surface verbatim).",
    schema: {
      type: "object",
      required: ["board", "module", "type", "title", "description"],
      properties: {
        board: { type: "string", description: "board UUID" },
        module: { type: "string", description: "module UUID" },
        type: {
          type: "string",
          enum: ["FLAG", "MANUAL", "INSTANCE", "EXTENSION"],
          description: "task type",
        },
        title: { type: "string" },
        description: { type: "string" },
        category: { type: "string", description: "default general" },
        points: { type: "number", description: "default 100" },
        visible: { type: "boolean", description: "default true" },
        acceptedAnswers: {
          type: "array",
          items: { type: "string" },
          description: "FLAG only: required non-empty array of accepted answers",
        },
        checker: {
          type: "string",
          description: "FLAG checker override (default AUTOMATIC)",
        },
        extensionKey: {
          type: "string",
          description: "required for EXTENSION tasks; names the installed provider",
        },
        checkerKey: {
          type: "string",
          minLength: 1,
          description: "Checker key of the installed extension provider; defaults to extensionKey",
        },
        template: {
          type: "string",
          description: "INSTANCE deployment template UUID",
        },
        version: {
          type: "number",
          description: "INSTANCE published template version",
        },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const type = String(i.type ?? "")
      if (!["FLAG", "MANUAL", "INSTANCE", "EXTENSION"].includes(type)) {
        return text(
          { error: "type must be one of FLAG, MANUAL, INSTANCE, EXTENSION" },
          true,
        )
      }
      const shared = {
        title: i.title,
        type,
        category: i.category ?? "general",
        description: i.description,
        points: i.points ?? 100,
        visible: i.visible ?? true,
      }
      const textPolicy = { required: true, minLength: 1, maxLength: 1000 }
      let payload: Record<string, unknown>
      switch (type) {
        case "FLAG": {
          const answers = i.acceptedAnswers
          if (
            !Array.isArray(answers) ||
            answers.length === 0 ||
            !answers.every((answer) => typeof answer === "string")
          ) {
            return text(
              { error: "acceptedAnswers (non-empty array of strings) is required for FLAG tasks" },
              true,
            )
          }
          const rawChecker =
            typeof i.checker === "string" && i.checker.length > 0
              ? i.checker
              : "AUTOMATIC"
          // The wire enum is AUTOMATIC; accept the brief's "AUTO" alias too.
          const checker = rawChecker.toUpperCase() === "AUTO" ? "AUTOMATIC" : rawChecker
          payload = {
            ...shared,
            submission: { mode: "TEXT", checker, text: textPolicy },
            acceptedAnswers: answers,
            instance: { enabled: false },
          }
          break
        }
        case "MANUAL": {
          payload = {
            ...shared,
            submission: { mode: "TEXT", checker: "MANUAL", text: textPolicy },
            instance: { enabled: false },
          }
          // Leave absent normally; if supplied, the backend rejects it verbatim.
          if (i.acceptedAnswers !== undefined) payload.acceptedAnswers = i.acceptedAnswers
          break
        }
        case "INSTANCE": {
          if (!i.template || i.version === undefined || i.version === null) {
            return text(
              {
                error:
                  "template (deployment template UUID) and version are required for INSTANCE tasks",
              },
              true,
            )
          }
          payload = {
            ...shared,
            submission: { mode: "TEXT", checker: "MANUAL", text: textPolicy },
            instance: {
              enabled: true,
              deploymentTemplateUuid: i.template,
              templateVersion: i.version,
            },
          }
          if (i.acceptedAnswers !== undefined) payload.acceptedAnswers = i.acceptedAnswers
          break
        }
        case "EXTENSION": {
          if (!i.extensionKey || typeof i.extensionKey !== "string") {
            return text(
              { error: "extensionKey is required for EXTENSION tasks" },
              true,
            )
          }
          const checker =
            typeof i.checker === "string" && i.checker.length > 0
              ? i.checker
              : "PLUGIN"
          payload = {
            ...shared,
            extensionKey: i.extensionKey,
            submission: {
              mode: "TEXT",
              checker,
              checkerKey: i.checkerKey ?? i.extensionKey,
              text: textPolicy,
            },
            instance: { enabled: false },
          }
          // Leave absent normally; if supplied, the backend rejects it verbatim.
          if (i.acceptedAnswers !== undefined) payload.acceptedAnswers = i.acceptedAnswers
          break
        }
        default: {
          return text(
            { error: "unsupported task type; use FLAG, MANUAL, INSTANCE or EXTENSION" },
            true,
          )
        }
      }
      const created = await client.require(
        "POST",
        `/api/v2/admin/boards/${i.board}/modules/${i.module}/tasks`,
        201,
        payload,
      )
      return ok({ taskUuid: created.body.uuid, type: created.body.type ?? type })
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
  {
    name: "actfb_task_attach",
    description:
      "Attach a file to a task through the presigned pipeline: presign → PUT upload → complete → poll until the scanner verdict. Returns the final status ATTACHED or REJECTED (with rejection code). Requires module.tasks.manage. The file content is base64 in the request; typical size cap is 1 GiB, but keep uploads small — the content sits in tool-call memory.",
    schema: {
      type: "object",
      required: ["board", "module", "task", "filename", "contentBase64"],
      properties: {
        board: { type: "string", description: "board UUID" },
        module: { type: "string", description: "module UUID" },
        task: { type: "string", description: "task UUID" },
        filename: { type: "string", description: "file name shown to participants, e.g. brief.txt" },
        contentBase64: { type: "string", description: "file bytes encoded as base64" },
        contentType: {
          type: "string",
          description: "MIME type (default: derived from the filename extension, fallback application/octet-stream)",
        },
        pollTimeoutSeconds: {
          type: "number",
          description: "how long to wait for the scanner verdict (default 45; warm ClamAV verdicts in seconds)"
        },
      },
      additionalProperties: false,
    },
    async run(client, input) {
      const i = asRecord(input)
      const content = Buffer.from(i.contentBase64, "base64")
      if (content.length === 0) {
        return text({ error: "contentBase64 decodes to zero bytes" }, true)
      }
      const contentType =
        (i.contentType as string | undefined) ??
        contentTypeForFilename(i.filename as string)
      // 1. Presign: the hash is computed here so the scanner's re-hash is a
      // true integrity check against exactly these bytes.
      const sha256 = createHash("sha256").update(content).digest("hex")
      const presign = await client.require(
        "POST",
        `/api/v2/admin/boards/${i.board}/modules/${i.module}/tasks/${i.task}/attachments/presign`,
        201,
        { filename: i.filename, contentType, size: content.length, sha256 },
      )
      const fileUuid = presign.body.fileUuid as string
      // 2. Upload to the presigned URL with the exact signed headers. This is
      // a raw S3 PUT: no Authorization header, no idempotency key.
      const uploadHeaders: Record<string, string> = {
        ...(presign.body.requiredHeaders ?? {}),
      }
      if (!uploadHeaders["Content-Type"] && !uploadHeaders["content-type"]) {
        uploadHeaders["Content-Type"] = contentType
      }
      const upload = await fetch(presign.body.uploadUrl as string, {
        method: "PUT",
        headers: uploadHeaders,
        body: new Uint8Array(content),
      })
      if (upload.status !== 200) {
        const detail = (await upload.text()).slice(0, 400)
        return text(
          { error: `upload PUT failed: HTTP ${upload.status}`, detail, fileUuid },
          true,
        )
      }
      // 3. Complete: queue the scan. 202 = accepted, VALIDATING is not final.
      const completed = await client.require(
        "POST",
        `/api/v2/admin/boards/${i.board}/modules/${i.module}/tasks/${i.task}/attachments/${fileUuid}/complete`,
        202,
      )
      const status = (body: any) => (body && typeof body.status === "string" ? body.status : "unknown")
      let last = completed.body
      // 4. Poll the task attachments until the scanner verdict lands.
      const timeoutMs = ((i.pollTimeoutSeconds as number | undefined) ?? 45) * 1000
      const deadline = Date.now() + timeoutMs
      while (!["ATTACHED", "READY", "REJECTED", "EXPIRED"].includes(status(last)) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        const task = await client.require(
          "GET",
          `/api/v2/admin/boards/${i.board}/modules/${i.module}/tasks/${i.task}`,
          200,
        )
        const found = ((task.body.attachments ?? []) as any[]).find(
          (a) => a.uuid === fileUuid,
        )
        if (found) {
          last = { status: "ATTACHED", ...found }
          break
        }
      }
      const done = status(last) === "ATTACHED"
      return text(
        {
          fileUuid,
          status: status(last),
          filename: i.filename,
          size: content.length,
          sha256,
          ...(status(last) === "REJECTED" ? { rejectionCode: last.rejectionCode } : {}),
        },
        !done,
      )
    },
  },
  {
    name: "actfb_task_attachments_list",
    description: "List a task's ATTACHED attachments (immutable clean-file metadata; no download URLs).",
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
      const task = await client.require(
        "GET",
        `/api/v2/admin/boards/${i.board}/modules/${i.module}/tasks/${i.task}`,
        200,
      )
      return ok({ attachments: task.body.attachments ?? [] })
    },
  },
]