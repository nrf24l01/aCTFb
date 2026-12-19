# Runtime instances — authoring, deployment, and lifecycle

A **runtime instance** is a participant-scoped environment provisioned on a
runner machine: one CONTAINER or VM workload per subject (user or team),
built from an immutable deployment template, isolated on its own network,
and reachable only through the endpoints the template declares.

This document covers the whole chain: authoring a template, publishing and
allowlisting it, binding it to a module or task, what happens when a
participant starts it, and how to diagnose failures.

## Tools

- **tplctl** (this repository, `cmd/tplctl`): offline template authoring.

  ```bash
  go build -o tplctl ./cmd/tplctl

  tplctl scaffold > my-lab.yaml        # starter manifest, validates clean
  tplctl validate my-lab.yaml          # parse + full platform validator
  tplctl render my-lab.yaml --param difficulty=hard   # see what would run
  ```

  `validate` runs the same validator the backend runs at publish time, with
  no server or database. Exit 1 means error-severity findings; warnings
  print but do not fail. `render` fills parameters and preview placeholders
  for generated values — real generated secrets are sealed per instance at
  provisioning time.

- **Admin UI**: Templates (draft → validate → preview → publish),
  Integrations (runner targets), Library (project packages).

## Authoring a template

A manifest declares one or more **nodes** (CONTAINER or VM), each pinned to
an immutable source (`image@sha256:`), with resources, environment, injected
files, endpoints, and post-provision checks. Parameters and generated values
(secrets) are declared at template level and rendered per instance.

Contract highlights (all enforced at publish — a manifest that publishes
cleanly will provision):

- `source.ref` must be `registry/image@sha256:<64 hex>`; mutable tags are
  rejected at publish (`SOURCE_REF_NOT_PINNED`).
- `protocol` is lowercase `tcp`, `http` or `https`; the parser normalizes
  case once at ingestion.
- Driver options are namespaced per driver (`docker:`, `kubernetes:`) and
  strictly decoded; no raw forwarding to other drivers.
- Package files are bounded (1 MiB per file, traversal/symlink/compression
  checks) and belong to the draft, not a published version.

Validate offline while authoring:

```bash
tplctl validate my-lab.yaml --files ./package-files
tplctl render   my-lab.yaml --param difficulty=hard
```

## Publishing and allowlisting

1. **Draft**: create in the admin UI, edit the manifest, add package files.
2. **Validate**: runs the platform validator; the draft stays editable.
3. **Publish**: stores an immutable, digested version (`v1`, `v2`, …).
   Published rows can never be edited or deleted — fixing a template means
   publishing a new version.
4. **Allowlist**: an exact version is approved for an exact board/module
   scope with exact integration targets (kind VM/CONTAINER + compute
   integration). No raw image refs or driver options are selectable by
   boards: they bind approved rows only.

The allowlist is a partial unique index: one active row per (version,
board, module). Revoking frees the scope for a new row.

## Binding

- **TASKS modules**: INSTANCE tasks reference the approved version at task
  creation. The binding is immutable after creation — changing versions
  means a new task.
- **PENTEST modules**: the module config carries the binding; every
  participant in the module gets their own environment from the same
  approved version.

Participants can only bind rows allowlisted for their board+module; a
global template admin creates those rows.

## Participant lifecycle

```
POST /instance (Idempotency-Key)          # subject-scoped concurrency quota
→ authorize (participant, audience, window, binding)
→ DesiredSnapshot (version id, digest, params, endpoints) + generation
→ instance row PROVISIONING + QUEUED operations
→ NATS job (ids only; no secrets, no provider config)
→ instance-worker: Orchestrator.HandleJob
     deadline re-check → binding/snapshot consistency (create/reset)
     → render (params + generated secrets sealed per instance)
     → leases (network fabric, host ports for PUBLIC endpoints)
     → driver Apply (docker/kubernetes/kubevirt/proxmox)
→ provider-confirmed RUNNING → finalize → events
```

Isolation (docker driver): dedicated `actfb-<instance>` internal network,
no host network/bind mounts/devices, CapDrop ALL, no-new-privileges,
read-only rootfs with sized tmpfs, CPU/memory/PIDs hard limits, ownership
labels (`actfb.instance/generation/node/managed`).

**Endpoints**: PRIVATE endpoints resolve inside the isolated fabric
(`10.200.x.x`). PUBLIC endpoints additionally get a worker-published host
port; the worker never publishes without an allocated lease, and expiry
releases both.

**Lifetime**: module defaults (initial TTL, max total, extend step × count)
with per-task overrides validated at save and re-checked transactionally at
extend. The deadline is re-read before provisioning and after Apply — a run
past its deadline is destroyed instead of leaked.

**Reset** (RECREATE) keeps the same subject placement and re-seals per-
instance secrets; **destroy** releases fabric, ports, and provider objects
and is never gated on the current template version (an errored instance can
always be cleaned up, even after an admin changed the binding).

## Generated secrets

`generated` values (password/hex/base64/uuid) are sealed per instance with
AAD bound to (instance, key). Reset rotates `rotateOnReset: true` values.
They are rendered into env/files at provision time and never returned by
any read API.

## Checkers and runner machines

A+D personal runs execute the checker on a **runner machine**: a compute
integration (docker/k8s endpoint, `dedicatedNodeVerified`) resolved from
the module's runner integration. The ad-worker ships the sanitized
checkouts through per-attempt platform volumes (Engine API archive
endpoint — host bind mounts are never used) and runs the checker with
network none, read-only rootfs, CapDrop ALL, uid 65534. The checker image
is digest-pinned and allowlisted on the worker.

## Failure modes and what they mean

| Symptom | Code / message | Cause and fix |
| --- | --- | --- |
| Start refused | `INSTANCE_ALREADY_EXISTS` | The subject already has a live instance. Destroy it first, or extend. |
| Start refused | `concurrent instance limit reached` | Subject concurrency quota (module config). Destroy an old instance. |
| Create fails | `REGISTRY_NOT_ALLOWED` | The image's registry is not in the integration's `registryAllowlist`. Add it in Integrations. |
| Create fails | `SOURCE_REF_NOT_PINNED` | Manifest references a tag, not a digest. Publish a version with `image@sha256:`. |
| Create fails | `ENDPOINT_PROTOCOL_UNSUPPORTED` | Protocol must be tcp/http/https (case is normalized at publish). |
| Create fails | `DEDICATED_NODE_NOT_VERIFIED` | The integration's `dedicatedNodeVerified` is not set; an operator must verify the runner first. |
| Pentest config fails | `INSTANCE_TEMPLATE_NOT_FOUND` | The pentest module has no approved binding — allowlist and bind a version first. |
| Provisioning fails | `INSTANCE_TEMPLATE_INVALID: snapshot does not match` | Create/reset against a stale binding; destroy and start fresh. (Destroy is never gated this way.) |
| Provisioning fails | `INSTANCE_PROVIDER_UNAVAILABLE` | Runner daemon unreachable, image pull failed, or provider error. Check the worker log for the full chain. |
| Reset refused | `RESET_LIMIT_REACHED` | Max resets used; the instance still runs until expiry. |
| Flag rejected | `FLAG_REJECTED` (422) | Wrong value, no stage information leaks. |

## Diagnosing

- Worker log carries the full provider error chain (interpolation errors,
  pull failures, driver apply failures) — `docker logs actfb-prod-instance-worker-1`.
- `audit_events` records per-attempt infra diagnostics for A+D
  (`ad.personal.run.infra`) with sanitized causes.
- Operation rows (`instance_operations`) keep per-node status and the
  sanitized error code; the instance aggregate status is the source for the UI.
- `RenderedNode` previews via `tplctl render` show env/files/checks without
  provisioning anything.
