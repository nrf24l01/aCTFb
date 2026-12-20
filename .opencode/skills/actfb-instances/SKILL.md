---
name: actfb-instances
description: Author, publish, allowlist, bind and test aCTFb runtime instance labs (deployment templates). Use when the user wants to create a lab, publish a template version, allowlist an integration, bind INSTANCE tasks or pentest modules, or start/observe/destroy participant instances.
---

# aCTFb runtime instances

Full reference: `docs/instances.md` (failure-mode table at the bottom).

## Offline authoring first

```bash
go build -o bin/tplctl ./cmd/tplctl
bin/tplctl scaffold > lab.yaml      # starter manifest, validates clean
bin/tplctl validate lab.yaml        # parse + full platform validator
bin/tplctl render lab.yaml --param difficulty=hard   # see what would run
```

Contract essentials: `source.ref` must be `image@sha256:<64hex>` (tags
rejected); `protocol` tcp/http/https (case normalized); package files ≤1 MiB;
`slug` unique repo-wide.

## Publish chain (admin, server-side)

If the actfb MCP server is configured, use its tools
(`actfb_board_create` → `actfb_template_publish` → `actfb_allowlist` →
`actfb_task_instance_create` / `actfb_pentest_bind` → `actfb_instance_start`
→ `actfb_instance_wait_running`). Otherwise one-shot with tplctl:

```bash
bin/tplctl verify lab.yaml --integration <compute-integration-uuid>
# the whole chain in one command: board+module → publish → allowlist →
# INSTANCE task → publish board → start → wait RUNNING → print endpoints → destroy
```

Step-by-step (or to keep the resources):

```bash
bin/tplctl board --slug my-lab --name "My lab" --module "Labs" --module-type TASKS --allowed INSTANCE
bin/tplctl publish lab.yaml --note "v1"
bin/tplctl allowlist --template <uuid> --version 1 --board <uuid> --module <uuid> --integration <uuid>
bin/tplctl task-instance --board <uuid> --module <uuid> --template <uuid> --version 1
bin/tplctl board-publish --board <uuid>
bin/tplctl instance --board <uuid> --module <uuid> --task <uuid> --action start --wait
```

Pentest labs: create the module with `--module-type PENTEST`, then
`bin/tplctl pentest-bind --board <uuid> --module <uuid> --template <uuid> --version 1`
instead of the instance task.

## Rules that bite

- Template versions are immutable; fixes = new version number.
- Allowlist is exact: version × board × module × integration target.
- INSTANCE task bindings are immutable after creation.
- Instance start is participant-scoped: the caller must be joined
  (`actfb_board_create` adds the admin automatically; tplctl verify does too).
- Destroy is never blocked by template changes — always cleanable.

## Failure table

See `docs/instances.md` § Failure modes: `REGISTRY_NOT_ALLOWED`,
`SOURCE_REF_NOT_PINNED`, `ENDPOINT_PROTOCOL_UNSUPPORTED`,
`DEDICATED_NODE_NOT_VERIFIED`, `INSTANCE_TEMPLATE_NOT_FOUND`,
`INSTANCE_ALREADY_EXISTS`, concurrency quota, stale-snapshot reset behavior.
