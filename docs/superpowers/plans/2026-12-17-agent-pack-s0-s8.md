# aCTFb Agent Pack S0–S8 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (native execution — the owner
> instructed continuous implementation without stopping at planning). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the agent-pack specification (S0–S8) in aCTFb: authoring projects with local Git,
package imports, immutable builds/artifacts, mixed Docker+Proxmox and Kubernetes+KubeVirt placement,
Pentest stage ledger, personal A+D repositories, and the full UI + operator bundle.

**Architecture:** Additive packages beside the existing seams: `internal/project` (bare Git + drafts +
releases), `internal/artifact` (blob metadata + resumable uploads), `internal/pkgcompose` (actfb.dev/v1
package grammar compiler above `internal/deployment`), placement profiles + per-fabric network leases in
`internal/instances`, driver extensions (multi-NIC Docker/Proxmox, k8s Jobs/Multus, KubeVirt CDI/multi-disk),
Pentest stage ledger and personal A+D Git Smart HTTP as adapters around existing services. Frontend: Library
feature, workspace screens with dynamic CodeMirror/Vue Flow, participant flag UX. Import direction frozen:
`deployment` never imports `runtime`; compiler sits above typed templates; provider clients stay in workers.

**Tech Stack:** Go 1.27 / Echo v5 / pgx / NATS JetStream / goose migrations (head 021, new 022+); git CLI with
fixed argument vectors; BuildKit for builds; S3 (existing platform/s3) for blobs; Vue 3 + TS + Tailwind
semantic tokens; CodeMirror 6 + Vue Flow loaded dynamically; Playwright e2e.

**Spec:** `/home/Technik12345/vscodeprojects/aCTFb/aCTFb-agent-pack.zip` extracted at `/tmp/opencode/agent-pack`
— `START-HERE.md`, `README.md` (owner decisions 1–6), `spec/01-integration.md` … `spec/07-delivery.md`.
Repository specs: `AGENTS.md`, `aCTFb_CODEX_TASK_v4.md`, `docs/swagger.yaml`, `docs/p1-core-contracts.md`,
`docs/access-authorization.md`, `docs/deployment-templates.md`, `docs/runtime-instances.md`,
`docs/quality-pass-v3/*`.

## Global Constraints (copied verbatim from the pack)

- Owner decision 3: "A component selects `runtime: container` or `runtime: vm`. … Kubernetes for containers and
  KubeVirt for VMs are mandatory alongside Docker and Proxmox. Demonstrate both mixed pairs. All three learning
  modes use the same release and placement mechanism."
- Owner decision 4: "Pentest starts the complete lab once. … Every flag is eligible from the start. No unlock
  graph or per-stage infrastructure. Reset preserves scores."
- Owner decision 5: "Each participant in a new individual A+D module gets one private, authenticated Git
  repository. … Push alone schedules zero builds and zero checks. The run is bound to the exact commit the
  participant saw."
- Package grammar: `apiVersion: actfb.dev/v1` only for the new package layer; native `actfb.dev/v1alpha1`
  DeploymentTemplate manifests stay untouched with limits 64 KiB / 1 MiB per file / 16 MiB package / 256 files /
  20 nodes preserved.
- Allowlists bind exact version, logical kind and integration; one integration per kind per binding; a
  Docker+Proxmox or Kubernetes+KubeVirt pair is the supported pair form; never silently select the first target.
- No flag/credential/build-context leakage: flags never enter build contexts, images, Git, UI diagnostics, logs,
  previews or exports; git data and private suites never leave trusted scopes.
- New async operations map to QUEUED → RUNNING → SUCCEEDED / FAILED / CANCELED / TIMED_OUT with separate
  cleanup status; 202 + operation ID + status URL; Idempotency-Key dedupe by (caller, scope, operation, key,
  request hash).
- Rollout behind scoped flags; missing optional workers leave baseline startup healthy; existing published
  boards and older external Git assignments keep working.
- never claim live provider evidence from mocks; blocked live tests leave an explicit open gate.

## Review Focus (failure modes → owning tasks)

1. **Legacy behavior regression** — old `actfb.dev/v1alpha1` imports, external A+D assignments, manual
   submissions, plugin paths must not change. → Task S0-T2 baseline tests; S7-T8 legacy-mode guard tests.
2. **Untrusted archive attacks** — path traversal, Windows absolute paths, links/devices, duplicate normalized
   names, encrypted entries, `.git` trees, zip bombs, recursive archives. → S1-T3 archive tests (A03).
3. **Cross-integration lease collisions** — repeated identical CIDRs on two subjects across two integrations.
   → S3-T2 fabric-unique lease constraint tests + S4-T4/S5-T4 repeated-CIDR live evidence (A10/A13).
4. **Flag/score integrity** — duplicate concurrent pentest submissions, replayed A+D runs, regrade double
   count. → S6-T3 concurrency tests + S7-T6 replay tests (A14/A16/A17).
5. **Privilege escalation through new endpoints** — use-only roles reading source, learner DTOs leaking hidden
   stages/private diagnostics. → S1-T7 grant matrix tests, S6-T4/S7-T7 DTO boundary tests (A19).

---

## Slice S0 — Baseline and integration map

- [x] **S0-T1** Verify HEAD `6490f14` matches reviewed snapshot; `go vet ./...` exit 0; `go test ./...` all
      packages pass; pack `verify.py` passes; migration head is `021`; Go 1.27.5 / Bun 1.4.5.
- [x] **S0-T2** Record integration map + contract deltas in `docs/implementation-plan.md` (new S0–S8 section).
- [x] **S0-T3** Cluster prerequisites: minikube 1.35.1 up (docker driver), KubeVirt 1.10.0 + CDI 1.67.0
      applied; record state in implementation plan (live-gate evidence tracked separately).

## Slice S1 — Projects, drafts, Git, imports, exports (migrations 022)

- [x] **S1-T1** `migrations/022_projects.sql`: `projects` (uuid, owner, slug, kind, access_scope, repo_path,
      archived_at), `project_grants` (project, grantee principal, level use/read_source/edit/publish), unique
      (owner_id, slug), `project_commits` metadata (project, sha, base_release, note, actor, created_at),
      `project_releases` (unique project+version, commit sha, lock digest JSONB, notes), `project_autosaves`.
      Up/down; constraint tests.
- [x] **S1-T2** `internal/project/repo.go`: bare-repository store under configurable root; git CLI fixed argv
      (`git --git-dir=…`), sanitized env, `receive.fsckObjects`, no hooks; create/init, commit-tree from staged
      tree, read tree at revision, head, history, expected-old-ref CAS. Tests with real git binary.
- [x] **S1-T3** `internal/project/archive.go` + tests: normalize TAR/TGZ/ZIP → in-memory tree {path, mode,
      bytes}; one wrapper dir canonicalization; reject traversal/absolute/Windows paths, links, devices,
      encrypted zip entries, dup names, >ratio nesting, `.git` trees; flat TAR == wrapped ZIP == TGZ identical
      trees, binary bytes+modes preserved (A01).
- [x] **S1-T4** `internal/project/service.go`: CreateProject (empty/archive/template), grant-aware authz,
      Draft get/put (CAS revision), Commit (expected base sha, note, per-path adds/deletes/renames with inline
      text or blob refs), autosave put/get, History, Diff (two revs), Restore (new commit), Export (TAR+ZIP).
      PG-backed tests (A04 crash-safe pieces: expected-revision CAS conflict).
- [x] **S1-T5** `internal/project/import_legacy.go` + tests: recognize legacy `task.tar` (instance: container,
      docker-compose.yml challenge/22, FLAG env, prepare/setup scripts); produce reviewable plan (SSH endpoint
      challenge:22 named endpoint, fixed-credential + fallback-flag warnings, prepare.sh inert flag); zero
      script execution; convert to Environment draft (A02).
- [x] **S1-T6** `internal/pkgcompose/parser.go` + tests: actfb.dev/v1 entry detection by root file (task.yaml /
      pentest.yaml / ad.yaml / manifest.yaml|environment.yaml / component.yaml / suite.yaml); classify archive
      into draft plan with learner/staff/build labels; duplicate-key rejection; unknown version/field rejection;
      actionable diagnostics {path,line,col,severity,code}. Full task example from pack produces draft with only
      listed learner assets (A02 second half).
- [x] **S1-T7** HTTP: `POST /api/v2/admin/projects`, list/get/patch, draft/files/commits/history/source-diff/
      export/restore, `POST /api/v2/admin/imports` (+/{id},/{id}/apply) with plan+expected hash; grant matrix
      tests (use-only cannot read source) (A04 part). Swagger additions + `make swagger` regeneration; frontend
      shared/api client update.
- [x] **S1-T8** Frontend: Library page (list, filters, empty states), New project + Import dialog (4 steps),
      Project workspace shell (tabs, header, Save/commit), Files tab with CodeMirror (dynamic import), History +
      diff view, Releases tab. Unit tests + one e2e import→edit→commit journey.

## Slice S2 — Artifacts, uploads, builds, first runnable container task (migration 023)

- [ ] **S2-T1** `migrations/023_artifacts_builds.sql`: `artifacts` (digest unique per project, media type,
      phys/virt bytes, provenance, integration, provider uid, state), `artifact_replicas`, `uploads` (principal,
      dest, quota reserve, expiry, part ledger, checksum), `build_jobs` (input hash, scope, state, lease,
      fencing, timings, log ref, outputs), `operations` unified operation rows. Tests.
- [ ] **S2-T2** `internal/artifact/store.go` + `upload.go`: S3-backed blob write/read by digest, resumable
      multipart upload service (start/part/complete/abort, part reconciliation, checksum verify), quota
      reservation, stale cleanup. Tests with real MinIO container if available else contract tests (A03 resume).
- [ ] **S2-T3** `internal/builder` package: BuildKit build worker entry (cmd/build-worker) — resolve sealed
      context → isolated build → push to scoped registry → read back digest → seal result; bounded logs;
      dedupe identical jobs by input hash; PREPARING/BUILDING/PUSHING/VERIFYING stages. Unit tests with fake
      buildkit client; real build behind a flag-gated integration test (A05).
- [ ] **S2-T4** OCI ingest: docker-save/layout archive → registry import without execution; verify layers+arch;
      digest pin. Compose import (pinned typed parser, no host interpolation) → typed components; unsupported
      keys listed; ports→endpoint preview (A06).
- [ ] **S2-T5** Compile Environment → DeploymentTemplate materialization: `internal/pkgcompose/compile.go`
      produces native manifest + per-node sources; publish release = immutable lock (tree hash, digest, suite,
      scoring); binding to board task with release; trial start/stop via existing instances service; subject
      flag injection through instance_secret_values + env/file material. End-to-end PG test: task start → flag
      verify → award once (A07 backend part).
- [ ] **S2-T6** Frontend: Builds tab (state machine), Operations drawer, Release publish flow, placement picker
      (profiles), trial dialog. Tasks tab runtime panel already exists — wire release-bound tasks.

## Slice S3 — Networks, volumes, placement (migration 023 extension)

- [ ] **S3-T1** Named networks/volumes model in package grammar + validation (duplicate IP/MAC per segment,
      reserved addrs, DHCP conflicts, impossible gateways, dangling links).
- [ ] **S3-T2** `instance_network_leases` extension: add `fabric` + `network_key` columns; unique
      (fabric, network_key, allocation_key) WHERE released_at IS NULL (keeps legacy single-claim columns);
      atomic multi-node reservation with compensating cleanup; desired/allocated/observed addresses tracked.
      PG tests incl. two integrations same CIDR (A10 core invariant).
- [ ] **S3-T3** Placement profiles: operator-owned config (profile → {container integration, vm integration,
      fabric id, namespace pool}); picker API filtered by release requirements + grants; mismatch = actionable
      error; profile check/smoke endpoints. Admin UI capability panel (probe + smoke).
- [ ] **S3-T4** Frontend Topology tab: Vue Flow graph ↔ YAML round-trip, palette, node cards, attachment dialog,
      list view with identical operations (keyboard-only two-NIC VM + container attach), canvas layout in
      `.actfb/layout.json` excluded from digest.

## Slice S4 — VM disks, Proxmox, Docker+Proxmox fabric

- [ ] **S4-T1** Disk upload/convert pipeline: QCOW2/RAW/VMDK/VHDX detection, OVA/ISO handling, conversion job
      with measured/virtual sizes, no sparse overcommit; artifact registration (A09 backend).
- [ ] **S4-T2** Proxmox driver extension: optional `DiskPreparer`/`MultiNIC` interfaces; template preparation
      (trusted importer creates managed VM_TEMPLATE from verified disk); clone + multi-NIC attach; capability
      gating. Real-proxmox gated test (skip when env absent) + unit tests with fake API (A09/A10 VM path).
- [ ] **S4-T3** Docker driver extension: multiple custom networks per container (docker API `NetworkingConfig`
      with per-network static IPs), isolated namespaces for repeated CIDRs; endpoint aggregation across NICs.
      Real-docker integration test with two same-CIDR networks (A10 container side).
- [ ] **S4-T4** Mixed Docker+Proxmox acceptance harness: two subjects × two networks with identical CIDRs,
      cross-kind connectivity probe, denied paths, reset/stop cleanup, lease release. Gated live test + script
      (`scripts/acceptance/mixed-fabric.sh`); record BLOCKED if provider unavailable.

## Slice S5 — Kubernetes, KubeVirt, mixed cluster (runs on local minikube)

- [ ] **S5-T1** Kubernetes driver extension: batch/v1 Job for finite checks (restartPolicy Never, deadline,
      status capture), optional Multus secondary networks via NetworkAttachmentDefinition claims (operator pool),
      pod multi-NIC exposure; egress deny preserved. Fake-clientset unit tests (A11 logic).
- [ ] **S5-T2** KubeVirt driver extension: CDI DataVolume import from artifact digest (upload → source PVC),
      clone per instance with WaitForFirstConsumer handling, multiple disks with boot order, multiple
      interfaces (masquerade default + secondary), VM job completion adapter; cleanup of VM/VMI/DV/PVC
      independently. Fake client tests + live-gated tests (A12).
- [ ] **S5-T3** Capability panel backend: integration probe endpoints (server/API version, CRD presence, RBAC
      verbs, storage classes, namespace pool capacity); smoke test endpoint creating disposable resources.
- [ ] **S5-T4** Mixed cluster acceptance harness (`scripts/acceptance/cluster-fabric.sh`): same two CIDRs, one
      Pod + one VM per subject, greeting exchange over shared secondary network, denied cross-subject, private
      disk writes, reset, one finite Job each kind, leak check, worker-kill reconcile. Live evidence on minikube
      (A13) — BLOCKED→open gate if VM execution fails in sandbox.
- [ ] **S5-T5** Deployment: RBAC examples (installer vs worker), namespace setup + quota docs, compose profile
      additions, config.yaml `placement` + `git` sections.

## Slice S6 — Pentest stages (migration 024)

- [ ] **S6-T1** `migrations/024_pentest_stages.sql`: `pentest_stage_defs` (module, key, title, points, flag_ref,
      visibility, version), `pentest_solves` (unique module+subject+stage_key immutable), verifier storage keyed
      by assignment. Tests.
- [ ] **S6-T2** Package → pentest binding: stages from Pentest package; environment flags named `portal.main`
      style → injection targets; every-flag-eligible-from-start (no unlock graph); lab = full environment start.
- [ ] **S6-T3** Unified flag endpoint `POST .../pentest/flags` (one field, no stage id; generic rejection;
      idempotent repeats; concurrent-safe under two simultaneous submissions — serializable tx tests); progress
      endpoint with visibility policies (visible/solved_only/hidden_total) excluding hidden data at DTO level;
      report endpoint preserved (A14).
- [ ] **S6-T4** Frontend Pentest: single header lab status, one flag field, progress per disclosure policy, reset
      confirm "stage credit will remain"; instructor panel stage editor. (A20 part.)

## Slice S7 — Personal A+D (migration 025)

- [ ] **S7-T1** `migrations/025_ad_personal.sql`: `ad_personal_assignments` (module+user unique, repo id,
      starter rev, branch, head, last tested run), `ad_run_attempts` (run, attempt no, idempotency key unique,
      expected commit), `ad_regrade_batches` (+ items, status, before/after). Legacy tables untouched.
      Discriminated assignment variant: keep `ad_repository_assignments` for external; new personal table
      references no integration (compat trap resolved explicitly). Tests.
- [ ] **S7-T2** Git Smart HTTP service (cmd/git-http or backend route group `/git/`): git http-backend CGI or
      native Go implementation over bare repos; per-request auth (token → assignment scope), branch policy,
      quotas; opaque repo IDs; deny anonymous. Real `git clone/push` integration test against httptest server.
- [ ] **S7-T3** Tokens: `POST/DELETE .../repository-tokens` (one-time secret delivery, hashed verifier, scope,
      expiry, revocation immediate). UI: clone command, issue/revoke dialogs (A15 UX).
- [ ] **S7-T4** Push handling: update ref + head + audit only; zero build/test dispatch on push (guard tests for
      webhook/hook/API paths); personal runs triggered only via manual route with expectedCommitSha +
      Idempotency-Key; conflict on moved head; frozen snapshot at dispatch (A15/A16).
- [ ] **S7-T5** Run execution for personal assignments: reuse checker isolation; fresh bounded environment;
      suite groups (public/private) with learner DTO filtering; infrastructure error vs failed tests; attempts
      history; same key replay returns original run (A16/A17).
- [ ] **S7-T6** Regrades: dry-run preview with deltas, apply batch (exactly-once), reverse batch with
      compensating revision; score adapter maps approved results only (A17 backend).
- [ ] **S7-T7** Frontend personal A+D page + instructor panel per spec Screen F. Legacy external mode stays
      default for old modules (guard tests).

## Slice S8 — Portability, QA, delivery

- [ ] **S8-T1** Migration/upgrade tests: clean install, populated upgrade (fixtures), downgrade safety check;
      feature-flagged-disabled boot test (A22).
- [ ] **S8-T2** Backup/restore: script + test restoring Git/DB/S3 consistency to staging install; GC dry run
      retains live dependencies (A21).
- [ ] **S8-T3** Full acceptance matrix run A01–A22 with commands + evidence in `REDESIGN_V3_REPORT.md`/
      `docs/implementation-plan.md`; BLOCKED items get open gates + reproducible scripts.
- [ ] **S8-T4** Operator/instructor quickstarts (minimal container, mixed cluster lab, personal repo course);
      release images rebuilt via existing GHCR workflow; docker-bake target check.

## Self-review notes

- Spec coverage: every A01–A22 maps to ≥1 task above (A01→S1-T3, A02→S1-T5/T6, A03→S1-T3+S2-T2, A04→S1-T4/T7,
  A05→S2-T3, A06→S2-T4, A07→S2-T5, A08→existing lifetime + S2-T5, A09→S4-T1/T2, A10→S3-T2/S4-T3/T4,
  A11→S5-T1/T4, A12→S5-T2/T4, A13→S5-T4, A14→S6-T3, A15→S7-T2/T3/T4, A16→S7-T4/T5, A17→S7-T5/T6,
  A18→S4-T4+S5-T4+S2-T5, A19→S1-T7+S6-T3+S7-T5, A20→S1-T8/S3-T4/S6-T4/S7-T7, A21→S8-T2, A22→S8-T1).
- Type consistency: single `internal/project`, `internal/artifact`, `internal/builder`, `internal/pkgcompose`
  vocabulary used throughout; migrations numbered sequentially from 022.
- Proportion: plan references spec pack rather than restating it; no code transcripts.
