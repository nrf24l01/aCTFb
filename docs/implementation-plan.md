# aCTFb implementation plan

Status: 2026-11-14, reconciled after the accepted P1 first slice, the remaining-stages master contract, the
additive `007`–`016` schema/Swagger implementation, the dependency/trusted-js/TEAM/Pentest completion pass, and the final integrated-review fix pass. Source of truth: working tree, `docs/swagger.yaml`, `docs/remaining-stages-contracts.md`, `docs/remaining-schema.md`,
`docs/p0-review.md`, `docs/p0-verification.md`, `docs/p0-auth-hardening-plan.md`,
`docs/p0-auth-hardening-verification.md`, `docs/p1-core-contracts.md`, `docs/p1-integration-verification.md`,
`docs/p1-security-review.md`, `docs/rustfs-migration.md`, `docs/rustfs-review.md`,
`docs/rustfs-s3-verification.md`, `docs/rustfs-fullstack-verification.md`, and the
three mandatory specs. Generated OpenAPI models are not features.

Status legend: **implemented** = code exists and was exercised; **partial** = code exists but is incomplete or
not acceptance-ready; **missing** = no working implementation; **pending** = an owner is actively landing it and
no acceptance evidence exists yet; **blocked** = requires another owner or external capability.

**Corrective visual v3 pass (2026-12-08, in progress):** authoritative requirements are now
`docs/quality-pass-v3/`; the single execution ledger is `docs/quality-pass-v3/EXECUTION.md`,
with requirement/evidence statuses in `REDESIGN_V3_REPORT.md`.

**2026-12-10 UI recheck — both fix rounds complete; acceptance gates outstanding:**
[requirement-by-requirement audit](quality-pass-v3/UI_RECHECK_2026-12-10.md).
Implemented and regression-tested in the first round: module/task principal invalidation,
open-task revalidation, board/module/task submitted-revision dirty baselines, tablet Scoreboard
entry, 240/320px editor canvases, preserved ordered-list numbering, explicit partial review
errors, readable review prose and flag validation retention. Second round: operator unsaved-work
protection (template/site dirty guards, submitted-revision preservation), complete discovery
pagination (admin board modules with unavailable-module state, access groups, per-source review
queues, admin users), cross-tab session coordination (Web Locks + BroadcastChannel/storage
fallback, no-secret events, generation-guarded refresh), answer-replacement confirmation,
own manual-evidence display, secondary UI (mobile users composition, YAML gutter, duplicate
Studio entry, recovery and legacy-policy copy), IME guards and an axe-core accessibility gate.
Fresh frontend: 114 files/1135 tests, production build; Go 50 packages + vet clean; real-backend
workspace/resume 2 passed and matrix/accessibility/secondary/session-tabs/compliance/primitives
8 passed (1 project-guarded skip). **2026-12-11:** the review-verdict end-to-end journey
is automated and green (`quality-v3-review-verdict.spec.ts`, real backend), fixing a real
backend defect it exposed (PENTEST listing 403 on boards without pentest modules → empty
page; failing-first regression in `internal/instances`); clean-env Go 50/50 + vet clean.
Fresh 44-capture evidence pack of the final state in `artifacts/v3-pack-2026-12-11/`
(both themes, nine widths, real verdicts, 0 errors/overflows) — local, uncommitted.
Remaining honestly unverified: physical-device IME,
screen-reader walkthrough, INSTANCE/provider lifecycle,
owner visual approval and WCAG certification. The 288-PNG pack remains evidence of `eb99e89`;
supplemental evidence is local and uncommitted.

- **Implemented, review pending:** modal-first tasks plus real canonical standalone links, dirty manual
  navigation protection, compact module grid, dense responsive Studio and shell switchers/account menu.
  Real backend reference journey passes at 320–3840px, including 20 modal cycles and lost-response
  idempotent retry; 1440 module category y=219.5px, six columns, 84px tiles; Studio 44px rows/12 visible.
- **Implemented, backend review approved / frontend review pending:** additive authorized, bounded board
  scoreboard matrix. Fresh real PostgreSQL service/HTTP tests and real-browser column pagination,
  canonical cells/score and mobile opt-in pass. Keyboard sorting and contiguous category headers are
  implemented and independently re-reviewed; fresh browser Enter/Space and sparse stress checks pass.
- **Partial:** full error/session feedback integration, secondary screens and cross-cutting journeys,
  stress/vertical-scroll/assistive-technology gates and fresh full-screen evidence pack.
- **Blocked by absent authoritative data:** reconstructible full score history and meaningful
  module-level ranking across external sources. No fabricated charts or scores.
- Owner visual approval remains **pending**; tests and screenshots do not imply approval.

**Completion pass (2026-11-14, Docker-only):** the remaining local seams above were closed and
re-verified without redoing the accepted baseline:

- Harness lifecycle: the root cause of orphaned `bun run dev` → Vite pairs was a background
  subshell whose PID, not its process group, was killed. `e2e/lib/service-lifecycle.sh` now starts
  every owned service as a process-group leader, records `/proc` start time to avoid PID-reuse
  kills, uses bounded TERM→KILL escalation inside that exact group, and preserves EXIT/INT/TERM
  status. A success/failure/signal/KILL/PID-reuse regression is
  `e2e/test-service-lifecycle.sh`; one controlled frontend start/stop left `0` matching owned
  dev-server processes. See `docs/all-stages-verification.md`.
- Plugin `Manifest.Dependencies`: strict declaration validation, semantic ranges (`^`, `~`,
  comparison, AND/OR), cycle detection, missing/disabled/incompatible handling on install, enable,
  upgrade and disable/remove. Install still never enables; missing dependencies are allowed only
  while disabled. Real-PostgreSQL tests cover both the resolver and actual lifecycle guards.
- Plugin `trusted-js`: manifest acceptance is gated by operator
  `ACTFB_PLUGIN_ALLOW_TRUSTED_JS` (default **false**) **and** explicit per-install/upgrade
  approval persisted in migration `014`. Browser mounting remains intentionally disabled and the
  separate-origin opaque iframe stays the default/only rendered mode; no JWT bridge or sandbox
  weakening was introduced.
- TEAM UI: a visible unjoined TEAM board now offers the real `POST /join` action before
  `TeamPanel` mounts; the browser test joins and then creates the team through the UI, not an
  API-only shortcut. The module list no longer turns the pre-join TEAM subject error into a
  page-level failure.
- Pentest: config now creates a `ScopePentest` deployment binding from the exact active allowlist
  and approved targets instead of requiring a pre-existing binding; the admin UI selects only
  approved immutable versions and no longer offers a rejected `providerIntegrationUuid`. The
  module page links to the Pentest page. Browser acceptance covers config → approved binding →
  Docker environment → durable text+file report → own-scope list → reviewer ACCEPT → environment
  destroy, with no independent TTL.

**Final integrated-review fix pass (2026-11-14):** all Critical/Important findings in
`docs/final-integrated-review.md` were addressed or explicitly ledgered. Highlights: collision-resistant
private plugin identities with reserved legacy mappings (`015`); token rotation on every start, bounded
`Manager.Close`, dependency-ordered recovery with dependency/trusted-js gates, backend shutdown wiring,
plugin-runner container reconciliation/StopAll, and PID-start-time-safe exec termination; INSTANCE
submissions use the MANUAL review/text contract (`016`); persisted text/file policies and PENTEST
draft/file atomicity; removed-participant instance read denial; TEAM own-score subject/place matching;
real hash-verified trusted-js ESM mounting with default-off operator and per-install approval; and
before/after Docker resource assertions in the harness. Evidence: `docs/final-review-fixes.md`.

**Resume integration pass (2026-11-13):** the cross-feature seams are wired and exercised:
`boards.WithScoreSource` (A+D), `boards.WithSubmissionSource` (canonical PENTEST),
`boards.WithInstanceBinder` (exact approved template version), admin audit-log, plugin validation
approval metadata, scoped approved-instance-template enumeration, and the 194/194 Swagger-handler
inventory. Migration `013` makes MANUAL text durable with an immutable task-type trigger; FLAG
rows keep `submitted_text` NULL.

Closed in this pass: the plugin checker now has a versioned manifest contract, real
process/PostgreSQL execution and delegation (`TestPluginCheckerEndToEndPG`); the plugin browser
lifecycle (install, explicit grants, enable, opaque iframe bridge, plugin API, disable, upgrade
with retained data) passes; P1R TEAM/manual text/clean scan/review passes; the A+D award is
verified on the canonical browser scoreboard; and `TestInstanceOrchestratorNATSDockerIntegration`
covers NATS→real Docker→HTTP marker→reset→allowlist→TTL→idempotent destroy retry. Browser
acceptance also found and fixed: cross-board participant leakage/duplication in the INDIVIDUAL
scoreboard query, rejection of boards containing bound INSTANCE tasks, hardcoded
`instance.canStart=false`, a disabled first-template publish button, unscoped allowlist creation,
and the stale “instance not supported” panel.

The historical Docker-only browser suite also passed the full template→allowlist→INSTANCE lifecycle:
create/validate/preview/first publish, board/module-scoped allowlist, INSTANCE task binding, board
publish, Start→real HTTP marker→Reset→HTTP marker→Destroy→removed
(`/tmp/actfb-docker-e2e4.log`, historical 5/5); the current suite is 7/7 in `/tmp/opencode/actfb-review-final3/`. The harness explicitly uses
`unix:///var/run/docker.sock`, refuses to inherit a Podman `DOCKER_HOST`, and fails clearly if the
Docker daemon is unavailable. Rootless Podman browser runs from the Docker outage are historical
non-Docker evidence only, not acceptance.

Still partial/blocked: real external OCI/registry credentials and live Proxmox/KubeVirt/VM targets
were not supplied, so only the Docker CONTAINER path is acceptance-verified. `trusted-js` package
acceptance/approval is implemented, but browser execution of such bundles remains an optional,
explicitly classified non-goal while the platform-origin serving contract is absent; the iframe
path remains the security default. External GitHub/GitLab credentials were not supplied. The
Pentest browser flow and plugin dependencies are no longer missing. See
`docs/all-stages-verification.md` (including its resumable ledger) and
`docs/remaining-runbook.md` for exact evidence and handoffs.

**Storage decision (2026-11-12):** the user explicitly selected **RustFS** as the S3-compatible object store,
superseding the prior MinIO-specific requirement in `aCTFb_CODEX_TASK_v4.md` (line 54). This is an
implementation substitution only: the S3 compatibility contract, private bucket, presigned URLs, environment
contract, and backend HTTP API remain unchanged. The earlier MinIO image-availability block is historical and
superseded, not a current requirement. RustFS is now **implemented/dev-verified**: the official
`rustfs/rustfs:1.0.5` pin is unchanged, the S3 contract passed, and the full canonical Compose stack with
`TestRustFSFullStackIntegration` passed in 32.69 s on 2026-11-12 (final acceptance rerun 34.18 s). The expanded
auth-hardening full Compose run later passed in 72.04 s on the final acceptance rerun (verifier report 70.42 s),
including reset/disabled-reset/SMTP-without-verification/retention-daemon/Redis checks. The separate
RustFS review is **complete**: R1 (userinfo client validation) and R2 (test URL redaction) are fixed and
verified; R3 documentation drift is reconciled. It is not a full-stack block. The RustFS development
replacement is **accepted** (all requested replacement steps complete); this does not make the whole P0 product
production-accepted. The only storage follow-up is a conditional operator decision on existing-object
migration; no data was assumed empty, copied, or deleted.

**P0 auth-hardening slice is locally accepted; the whole P0 product is still not production-accepted.** The
core P0 path, auth-hardening slice, and expanded full Compose gate are implemented and independently verified.
005 schema, password reset, immediate access-token revocation for **both** password mutations, reset mail, F5
Redis limiter/trusted proxy, and the retention command are done. The independent review's H1/H2/M1/M2 findings
are **fixed and verified**, and retention Compose/daemon wiring is **done and live-tested**. Completion is now
conditional only on the explicit production limits and the remote CI gate: remote CI is unverified because no
push/commit was requested. Production multi-instance deployments must use Redis for rate limiting, actual
trusted-proxy CIDRs, TLS `secure_cookies=true`, and least-privileged PostgreSQL/S3 roles. **P1 first slice is
ACCEPTED for the defined local scope** (`docs/p1-security-review.md` final verdict GREEN): PRIVATE + INDIVIDUAL +
OPEN/CLOSED + TASKS + FLAG/TEXT + AUTOMATIC, 16 accepted answers max, 33 existing board routes + 6 additive RBAC
routes. Final evidence: P1 HTTP PASS 43.21 s, Docker-profile browser PASS 12.1 s test / 12.6 s total with no
workaround, frontend 8 files/39 tests + typecheck/build, Go test/vet/build/race, six canonical schemas, real-PG
barriers. Findings P1-01, P1-02, P1-03/03R, P1-04, P1-05, L2, and L3 are all fixed and verified. This is **not**
full P1 (all 153 operations), not production, and not runtime/UI completeness. Remote CI is unverified (delivery
condition, not a code finding); `submission.read` remains a documented post-read audit side effect. At the time
of the P1 slice acceptance, broader 4B template/instance/extension RBAC,
TEAM/public/MANUAL/INSTANCE/Audience/access-groups/files, P2, plugins, and runtime drivers were missing; the
resume pass above supersedes that status. Do not mark the whole product complete or production-ready.

**Auth-hardening status:** `docs/p0-auth-hardening-plan.md`, `docs/p0-auth-hardening-verification.md`, and
`docs/p0-auth-hardening-review.md` record the implemented contracts, evidence, and fixed review dispositions.
`005` and its real-PostgreSQL test PASS; auth reset/revocation, mail, F5, retention command, and Compose retention
daemon are implemented and tested. No further design choice is introduced here.

**P1 first slice — ACCEPTED, local scope:** `docs/p1-core-contracts.md` is the approved/corrected contract and
`docs/p1-security-review.md` is GREEN. `006` and real-PG tests, additive Swagger RBAC/models, live scoped
authorizer + 6 RBAC routes, the 33-route board domain, and the Vue UI are implemented. Final review evidence: P1 HTTP
PASS **43.21 s**; Docker-profile Playwright PASS **12.1 s test / 12.6 s total** with no admin-list workaround
(desktop + 390×844 phone, two scorer rows, outsider private 403); frontend 8 files/39 tests + typecheck/build; Go
test/vet/build/race; six canonical live responses valid; real-PG barriers for late submission, auto-expiry, duplicate
grant, sibling 404, and audit fault injection. Historical evidence retained: earlier 41.14 s/123.69 s HTTP and 12.4 s
browser runs; P0 fast 10.01 s and full RustFS/006 76.92 s from the prior full-stack gate (boot path unchanged, not
rerun for this reconciliation). P1-01 UI policy, P1-02 locked timestamp/window recheck, P1-03/03R transactional live
authorization with fresh clock and requested-expiry recheck, P1-04 multi-module OR/query, P1-05 future-module 403 +
approved minimal UPCOMING metadata, L2 uniform sibling 404, and L3 transactional core-mutation audit are all fixed
and verified. Residual: `submission.read` post-read audit is not transactional (documented, non-blocking); remote CI
unverified. This is not full P1/all 153 operations or production/UI/runtime completeness. At that time, broader 4B
template/instance/extension RBAC, TEAM/public/MANUAL/INSTANCE, Audience/access-groups/files, P2, plugins, and runtime
drivers were missing; the resume pass above supersedes this status.

The approved P1 architecture/scope corrections are already applied in the contract: board-wide editor may
create/update/delete modules in its board; module-scoped editor may update/delete only its assigned module/tasks
and cannot create siblings; participants use only `submission.read_own`; owner delete/archive is reserved to
global admin; join windows and staff-not-participant rules are explicit; the authorizer reads live DB state.

## Verification record

### Historical failures (not current)

These were real at the start of P0 and are recorded for context only:

| Check | Historical result | Resolution |
|---|---|---|
| `go test ./...` / `go vet ./...` | failed to build `cmd/backend` and `internal/users/http` | fixed by the bootstrap/auth slices |
| Migration `001_init.sql` | invalid trailing comma; never applied to the audited dev database | repaired before first successful application |
| Auth/config test failures at an intermediate review | fake store missing `consumeEmailVerification`; two config validation subtests; one rate-limit assertion | resolved by the completed auth/rate-limiter/config follow-ups |
| Canonical MinIO images / full Compose | Docker Hub denied/unauthorized and Quay had no manifest, so the full stack could not start | **historical and superseded** by the user's explicit RustFS decision on 2026-11-12; the replacement RustFS full stack now passes |

Do not treat those transient failures as the current state.

### Current independent verification

Verifier session: `ses_e30a3e0deffen3bhuIVyN6o7M4`; runtime-reported model:
`bobr-cli-proxy/ali/deepseek-v4.1-flash` (BobrSeek v4.1 Flash). Full integration evidence is in
`docs/p0-verification.md`; final acceptance disposition is in `docs/p0-review.md` (same runtime-reported model).

| Gate | Command | Observed result |
|---|---|---|
| Full tests | `go test ./... -count=1` | **PASS**, all packages |
| Vet | `go vet ./...` | **PASS** |
| Build | `go build ./...` | **PASS** |
| Race, all packages | `go test -race ./... -count=1` | **PASS**, all packages |
| P0 live smoke | `ACTFB_P0_INTEGRATION=1 go test ./internal/integration -run TestP0AuthEmailIntegration -v -count=1 -timeout 10m` | **PASS**, 8.53 s in the hardening verification |
| P0 repeatability | same with `-count=2` | **PASS** both runs (8.14 s / 8.10 s earlier run) |
| Fresh PostgreSQL | backend startup on new DB | smoke applies goose 1–6; migration assertions pass |
| Historical pre-005 migration run | isolated PostgreSQL schema | **PASS**; pre-004 sessions backfilled, 004 down preserves rows, 003/004 and full down/up pass |
| Migration test 001–006 | isolated PostgreSQL schema | **PASS**; 005 auth-version/reset and 006 board/RBAC/score schema, FK/unique/down-up |
| Password reset + auth version | real-PostgreSQL auth suite + expanded full stack | **PASS**; reset 202 known/unknown same body, token from Mailpit, confirm 200, old access/refresh denied, replay 410, invalid 422, expired 410, both password mutations increment `auth_version` |
| Retention command | real PostgreSQL + live one-shot | **PASS**; `auth_sessions`/verification/reset 8-day rows removed, 6-day/future rows kept, second run deletes 0, users unchanged |
| Redis limiter/trusted proxy | real Redis + full-stack host backends | **PASS**; atomic shared quota, 11th login 429 across processes, forged XFF ignored, Redis outage `/ready` 503 / auth 500 / cookie preserved |
| Running backend | real process + Compose subset | `/health` 200, `/ready` 200 |
| Auth HTTP | register/login/rotate/`me`/logout | **PASS** |
| Email chain | HTTP → NATS JetStream → STARTTLS SMTP → Mailpit | **PASS**; verification and reset tokens, confirm/status/replay checks |
| F3 family isolation | focused real-PG tests + HTTP smoke | **PASS**; logout/expiry/concurrent replay revokes only the affected family |
| F4 CORS / F6 secure cookies | unit + HTTP smoke | **PASS**; exact-origin preflight and forged-XFP cookie tests |
| F8 refresh 500 handling | auth handler test | **PASS**; internal error preserves cookie, invalid token clears |
| Token/limiter hardening | hashed single-use verification/reset tokens + Redis limiter/trusted proxy | **implemented and verified**; memory backend is legacy/single-process only |
| Global roles | normal user promoted by the operator CLI | admin immediately visible via `/me`; registration/profile cannot grant admin |
| Backend admin CLI (`017`) | **implemented, real-PG tested** | built-in `backend admin create/list/promote/demote/reset-password`; hidden TTY or bounded `--password-stdin`; email-verified first admin without SMTP/NATS; last-enabled-admin advisory lock shared with HTTP; transactional audit/session revocation; `017` makes CLI audit actor NULL |
| Shutdown/hygiene | SIGTERM both processes; scan logs | graceful shutdown markers present; no secret/token/hash leakage found |
| Expanded RustFS full Compose | `ACTFB_RUSTFS_INTEGRATION=1 ... TestRustFSFullStackIntegration` | **PASS**, final acceptance rerun 72.04 s (verifier 70.42 s); includes reset, disabled-reset, SMTP-without-verification, auth-version revocation, retention daemon/one-shot, Redis outage/shared quota, Mailpit, secret scan |
| Independent security review | prior review + new hardening review | prior F2/F3/F4/F6/F7/F8/F9/F10/F12 fixed; new `docs/p0-auth-hardening-review.md` **H1/H2/M1/M2 fixed and verified**, no blocking actual bug remains |
| CI workflow | `.github/workflows/go.yml` | local `actionlint` **PASS**; GitHub-hosted execution **unverified** |
| Whole Compose stack, historical MinIO attempt | full `up --build` incl. canonical MinIO | **BLOCKED at the time** (Docker Hub denied/unauthorized; Quay no manifest). **Historical and superseded**; not a current gate |
| RustFS S3 contract | opt-in `TestRustFS_S3Contract` against `rustfs/rustfs:1.0.5@sha256:b81d16a9…` | **PASS**; private bucket, put/get/head/delete, presign GET/PUT, metadata, tamper/expiry rejection, path style |
| RustFS full Compose stack (earlier) | `ACTFB_RUSTFS_INTEGRATION=1 ...` | **PASS**, 32.69 s; storage-init first+rerun, non-root UID, auth/email, secret scan |
| RustFS review | independent review + R1/R2 fixes | **complete**; R1 userinfo client validation and R2 test URL redaction fixed/verified; R3 docs reconciled |
| Optional noncanonical Compose (historical) | pgsty/silo + pgsty/mc overrides | **PASS per earlier infra evidence**, but explicitly noncanonical and **not accepted** as an equivalent provider or as the RustFS replacement |

### P1 implementation verification (2026-11-13; historical 2026-11-12 retained where noted)

| Gate | Result |
|---|---|
| Migration 006 real PG | **PASS**; 001–006, composite FKs/unique bindings/one accepted/idempotency/down-up |
| Scoped RBAC 6 routes real PG/HTTP | **PASS** for first-slice scope; live DB roles/disabled/expiry/revoke |
| Board domain 33 routes real PG flow/idempotency/scoped security | **PASS**; P1-02/P1-03/P1-04/P1-05 gates pass |
| Real-HTTP P1 core (`ACTFB_P1_INTEGRATION=1`) | **PASS 43.21 s** (final review); historical: 41.14 s then nullable adapter/live binding 123.69 s |
| Canonical P1 schema/JSON | six live responses valid against flattened models; contract test PASS 6/6 |
| P1 schema/generated | Swagger valid; 358 model files (9 new + 14 modified); model handoff finished; all Go gates PASS |
| Nullable BoardRoleBinding validation | validator adapter accepts vendor `x-nullable`; invalid UUID/date/enum/extra props still reject; not an API bug |
| Playwright Docker profile | **PASS 12.1 s test / 12.6 s total** (final review); no workaround; desktop + 390×844 phone, two scorer rows, outsider private 403; historical 12.4 s |
| Frontend Bun gates | **PASS** 8 files / 39 tests, typecheck/build |
| P0 fast / full RustFS 006 | historical **PASS** 10.01 s / 76.92 s; boot path unchanged, not rerun for P1 acceptance |
| Go test/vet/build/race | **PASS** |
| P1 security fixes | P1-01, P1-02, P1-03/03R, P1-04, P1-05, L2, L3 all fixed and verified |
| P1 security review | **GREEN — first slice accepted (local)** `docs/p1-security-review.md` |
| Remote CI | **UNVERIFIED** — no push/commit authorized; delivery condition, not a code bug |

The P0 auth/email smoke starts only `postgres`, `nats`, `cert-init`, and `mailpit` from `docker-compose.dev.yaml`,
with a unique Compose project, ephemeral ports, and in-memory generated secrets. It runs the real backend and
notification binaries, not mocks. It is not the full-stack gate and does not exercise S3/RustFS. The separate
opt-in `TestRustFSFullStackIntegration` starts the full Compose stack including RustFS and passed in **72.04 s**
on the final acceptance rerun with the expanded auth-reset/disabled-reset/SMTP-without-verification/retention-
daemon/Redis checks (verifier report 70.42 s; earlier RustFS pass: 32.69 s).

### Independent security review status

The prior read-only security review is **completed and followed up**. The new auth-hardening review
(`docs/p0-auth-hardening-review.md`) is **completed and locally accepted after fixes**: H1 disabled-reset denial,
H2 mail runtime gating, M1 exact-case account buckets, and M2 user→family logout lock order are fixed and
verified. No blocking actual bug remains. Functional E2E passing is not whole-product production acceptance.
Prior disposition:

- **F2 `.env` ignore** — fixed/verified; `.env` and `.env.*` ignored, `.env.example` trackable.
- **F3 refresh-token family/replay** — fixed/verified: migration 004, family-scoped rotation/reuse, reasons,
  real-PG replay/logout/expiry/concurrency tests and HTTP smoke.
- **F4 CORS / F6 secure cookies** — fixed/verified: exact-origin credentialed CORS, secure-cookie default true,
  explicit dev false, no X-Forwarded-Proto trust; unit and HTTP smoke coverage.
- **F7 notification scope / F9 validation / F10 drain budgets** — fixed/verified: split Compose env, public
  cert only, full notification config/template validation, permanent template errors, restart policy, separate
  shutdown contexts.
- **F8 refresh 500 cookie preservation** — fixed/verified.
- **F12 docs** — reconciled in this plan, the runbook, and the infrastructure/bootstrap docs; the stale
  auth-findings sentence in `docs/dev-infrastructure.md` was removed by its owner during the RustFS pass.
- **F1 untracked files** — delivery-state fact only; no staging/commit requested, not a functional blocker.
- **F5 distributed limiter/trusted proxy** — implemented/verified: Redis atomic shared quota, explicit memory legacy backend, trusted-CIDR right-to-left XFF middleware, outage behavior, forged-XFF rejection. Production multi-instance requires Redis; real external proxy hop behavior remains a residual integration gap.
- **F11 retention** — implemented/verified: `cmd/retention` one-shot/daemon, real-PG bounded batches, expired-older-than-7-days only, unexpired rows preserved; Compose retention daemon live-verified (PID 1, PG-only env, 1 CPU/1 GiB/256 PIDs, graceful SIGTERM).
- **New auth-hardening review** — `docs/p0-auth-hardening-review.md` is **complete and locally accepted after fixes**. H1/H2/M1/M2 are fixed/verified; no blocking actual bug remains. Remote CI is still the unverified gate.
- The MinIO full-stack gate is **historical and superseded** by the user's explicit RustFS decision. The optional
  noncanonical fork pass is not accepted as an equivalent provider. The official RustFS S3 contract and full
  Compose stack **passed**; the separate RustFS review is **complete**, with R1/R2 fixed/verified and R3
  reconciled, not a full-stack block. No existing object data was migrated or deleted.

## Component inventory

### Infrastructure / platform

| Area | Status | Evidence / gap |
|---|---|---|
| Config loader/validation | **implemented** | `CONFIG_FILE` + env overrides; email-verification and password-reset periods; `AUTH_RATE_LIMIT_BACKEND`; `web_app.trusted_proxies`; `secure_cookies`; exact `allowed_origins`; tests |
| PostgreSQL client | **implemented (basic)** | pgxpool + stdlib, ping/close, readiness callback; no reconnect/metrics |
| Goose runner | **implemented** | `goose.UpContext`; verified on fresh DB and isolated-schema test |
| Redis / S3 clients | **implemented / S3 dev-verified** | Redis is consumed by the F5 auth limiter (atomic Lua, real Redis tests); production multi-instance requires Redis. `internal/platform/s3` is provider-neutral and passed the official RustFS contract |
| NATS JetStream publisher | **implemented for P0** | backend creates `EMAIL_TASKS`; publisher uses `google.golang.org/protobuf`; reset oneof/templates live-tested; stale gogo dependency removed |
| SMTP notification worker | **implemented for P0** | durable worker, verification + password-reset templates, explicit ACK/NAK, STARTTLS Mailpit, graceful drain; live delivery verified |
| Docker Compose dev stack | **implemented / dev-verified** | Expanded full RustFS Compose PASS, final acceptance rerun 72.04 s (verifier 70.42 s): reset, disabled-reset, SMTP-without-verification, auth-version revocation, retention daemon/one-shot, Redis outage/shared quota, Mailpit, secret scan. Earlier canonical pass 32.69 s |
| Observability | **partial** | `/health`, `/ready` (Postgres/Redis/NATS when enabled), request IDs, structured logs, panic recovery, redaction; metrics absent |
| Automated tests / CI | **partial** | test/vet/build/race PASS; expanded auth/reset/retention/Redis and full-stack suites PASS; local `actionlint` PASS; workflow not run remotely |

### Auth / users

| Area | Status | Evidence / gap |
|---|---|---|
| HTTP bootstrap | **implemented** | Echo router, health/ready, startup migrations, dependency wiring, graceful shutdown |
| Register/login/refresh/rotate/logout/me | **implemented for P0** | independently verified against real PostgreSQL |
| Refresh sessions | **implemented** | `auth_sessions`, hashed tokens, unique/FK/index constraints; rotation and logout verified |
| Session family/reason (`004`) | **implemented and verified** | `family_id` backfilled, `revoked_reason` (`legacy` for revoked rows), family index; all session inserts/rotation/logout/password-change use family scoping; real-PG replay/logout/expiry/concurrency tests and HTTP smoke pass |
| Global roles/disabled/createdAt | **implemented** | DB constraints + `/me` live role lookup; admin promotion verified |
| Email verification | **implemented for P0** | `auth_email_verifications`; hashed single-use token; HTTP → NATS → SMTP → Mailpit → confirm verified; replay 410 |
| Password reset | **implemented and verified** | `005` schema + service/HTTP/mail; 202 anti-enumeration, reset email, atomic confirm, old access/refresh denied, replay 410, invalid 422, expired 410 |
| `005` password-reset schema / auth version | **implemented, tested** | `users.auth_version` + `auth_password_resets`; real-PG migration test covers backfill, constraints/indexes, down/up |
| Auth rate limiting | **implemented (F5)** | Redis atomic limiter across processes, explicit memory legacy/single-process mode, trusted-CIDR XFF middleware, outage 503/500/no fallback; production multi-instance requires Redis |
| Session/token retention | **implemented and deployment-verified** | `cmd/retention` one-shot/daemon, real-PG aged/boundary/unexpired/batch/concurrency/cancel tests; Compose daemon live-verified with PID 1, PG-only env, resource limits, health dependencies, graceful SIGTERM |
| Access revocation on password change/reset | **implemented** | both `ChangePassword` and reset increment `auth_version`, revoke refresh sessions, and invalidate stale access tokens via live `ver` claim compare |
| CORS / production cookie policy | **implemented and verified for P0** | exact-origin credentialed CORS; `secure_cookies` default true, dev false, no raw X-Forwarded-Proto trust; trusted-proxy CIDR middleware implemented, real external proxy hop remains a residual integration test |
| Scoped RBAC (`board_owner`, `board_editor`, `reviewer`) and `Authorize()` | **implemented and locally accepted for the first-slice 6 routes** | live-DB authorizer/role CRUD wired; P1-03/03R transactional checks verified; supplemental/plugin permissions and template/instance RBAC are frozen in `remaining-stages-contracts.md` §5.1 |
| AccessGroup/Audience/Team authorization | **implemented and browser-verified** | migration `007`, `internal/access` policy, boards team integration, PUBLIC/INVITE_ONLY/audience gating and TEAM scoreboard; no explicit-422 stub remains |

### Domain / API / UI / extensions

| Area | Status | Evidence / gap |
|---|---|---|
| OpenAPI contract | **implemented as contract; additive remaining routes added** | 2026-11-13 snapshot: 143 paths / 194 operations / 401 definitions; 39 P1 operations implemented (33 board + 6 RBAC); all remaining operations have handler/worker code. Current inventory after the organizer UX pass: **205 operations / 152 paths** (`docs/organizer-ux-verification.md`) |
| Remaining schema `007`–`016` | **implemented, real-PG PASS** | teams/access/audiences/subjects; files/manual/events; deployment/runtime/pentest; plugins; A+D; 012 allowlist/lease/immutability/AD invariants; 013 durable MANUAL text/immutable snapshot; 014 explicit trusted-js approval; 015 reserved private plugin identities; 016 INSTANCE text guard; down/up preserves P0/P1 |
| Board / Module / Task / Submission / Score (individual FLAG) | **accepted — local first slice** | 33 routes; real-PG flow/idempotency/scoped security; six canonical live responses; P1-01..P1-05 + L2/L3 fixed/verified |
| P1 learning flow (individual) | **accepted — local first slice** | HTTP PASS 43.21 s; Docker-profile browser 12.1 s test / 12.6 s total; not production/all-153 |
| Remaining P1: TEAM scoring, PUBLIC/INVITE_ONLY, access groups, audiences, MANUAL, files | **implemented and browser-verified** | real-PG service/HTTP tests plus full-stack browser TEAM join → create team through the UI, manual durable text, clean scan, reload and reviewer accept |
| Scoped file drafts / presign / clean callback | **implemented, real RustFS+ClamAV verified** | clean → READY, EICAR → rejected with `MALWARE_DETECTED`, NATS scan trigger delivered; browser upload passes |
| Deployment templates / instance runtime | **implemented; Docker-only orchestrator and browser acceptance PASS** | NATS→real-Docker orchestrator covers HTTP/reset/allowlist/TTL/idempotent destroy; Docker-only browser covers template publish, scoped allowlist, INSTANCE start→HTTP→reset→HTTP→destroy |
| Instance lifetime policy (per-task TTL + student extend) | **implemented** (migration `019`); see `docs/instance-lifetime-verification.md` | task/module/global precedence, frozen snapshot, hard-deadline clamp, idempotent EXTEND with one-credit semantics, worker deadline recheck, module concurrency enforcement |
| Pentest / universal VM | **Docker CONTAINER path implemented/browser-verified; external VM blocked** | config creates an exact approved binding; browser covers environment, durable text+files, own scope and reviewer accept, no independent TTL; live Proxmox/KubeVirt/VM credentials still absent |
| Attack+Defense + Git checker | **implemented; local acceptance PASS** | local Gitea acceptance and real Docker checker pass; external GitHub/GitLab credentials absent |
| Plugin system (CTFd-style addons) | **implemented except external OCI credentials** | manager/protocol/runner/examples, real process checker, browser lifecycle/upgrade, dependency guards, token rotation/Close/recovery, collision-resistant private identities, plugin-runner orphan cleanup, and hash-verified trusted-js ESM mount behind operator + per-install approval; external registry credentials absent |
| Frontend (Vue 3 + TS + Vite) | **implemented for current slices** | `frontend/**`; Bun 68 tests/typecheck/build PASS; full-stage Docker browser plugin/trusted-js/P1R/A+D/Pentest/INSTANCE plus P1 FLAG flows pass (7/7) |
| CI/CD/production Compose | **partial** | Go/frontend/P1/RustFS jobs pass locally + actionlint; remote CI unverified; no commit/push |

## 2026-11-14 completion evidence (Docker-only)

| Check | Command | Result / artifact |
|---|---|---|
| Harness lifecycle regression | `bash e2e/test-service-lifecycle.sh` | PASS success/failure/SIGTERM/KILL/PID-reuse; zero owned probes left |
| Controlled frontend lifecycle | one `service_start frontend` + HTTP GET + `services_stop_all` | PASS; `remaining_owned_devserver_processes=0` |
| Go build/vet | `go build ./... && go vet ./...` | PASS |
| Full Go suite | `ACTFB_TEST_POSTGRES_DSN=... go test -p 1 ./...` | PASS (`/tmp/opencode/last-go.log`) |
| Race on changed packages | `go test -race -p 1 ./internal/plugins ./internal/instances ./internal/boards` | PASS |
| Migrations 001–016 | `go test ./internal/platform/postgres -run 'TestMigrationsCleanSchema|TestMigrationsRemainingStages'` | PASS, schema version 16, 015/016 down/up preserves plugin rows |
| Plugin dependency + trusted-js PG | `go test -p 1 ./internal/plugins -run 'TestPluginDependencyResolutionRealPostgres|TestPluginLifecycleDependencyGuardsPG|TestPluginTrustedJSRequiresOperatorAndPerInstallApprovalPG'` | PASS |
| Pentest binding PG | `go test -p 1 ./internal/instances -run 'TestPentestConfigCreatesBindingFromApprovedAllowlistRealPostgres|TestPentestEnvironmentAndSubmissionRealPostgres'` | PASS |
| Frontend | `cd frontend && bun run typecheck && bun run test -- --maxWorkers=1 && bun run build` | PASS, 13 files / 68 tests |
| Workers | `make workers` | PASS |
| Docker full-stage browser | `E2E_KEEP=1 E2E_WORKDIR=/tmp/opencode/actfb-review-final3 ./e2e/run-full-e2e.sh` | **7/7 PASS**, 0 new containers/volumes, core/Vue hashes unchanged; report `/tmp/opencode/actfb-review-final3/playwright-report` |
| Cleanup evidence | post-run `ps` and `docker ps` filters | 0 owned Vite/Bun/Playwright/Chromium processes, 0 `actfb-full-*` containers; three leaked instance containers from earlier failed iterations were verified by `actfb.managed=true` and removed |

## P0 checklist

| ID | Task | Status | Note |
|---|---|---|---|
| P0-1 | Baseline and inventory | **done** | this document |
| P0-2 | `go test` / `go vet` / `go build` | **done, PASS** | independent verifier |
| P0-3 | Repair `001_init.sql` for clean dev DB | **done** | never applied; safe fix |
| P0-4 | Auth/session schema (`002`) | **done** | roles/disabled/createdAt + sessions |
| P0-5 | Real-PostgreSQL migration test | **done, PASS** | 001–006, 004/005/006 backfill/down/up, idempotent, full down/up |
| P0-6 | HTTP bootstrap, health/ready, lifecycle | **done, PASS** | running backend verified |
| P0-7 | Register/login/refresh/logout/me + email verification + password reset | **done for P0 path, PASS** | reset/auth-version/mail live-verified; review H1/H2/M1/M2 fixed/verified |
| P0-8 | Full Compose `up --build` smoke | **done, PASS** | expanded `TestRustFSFullStackIntegration`, final acceptance rerun 72.04 s (verifier 70.42 s; earlier 32.69 s), includes reset/disabled-reset/SMTP-without-verification/retention-daemon/Redis |
| P0-9 | Unit/integration/race tests | **done, PASS** | full `-race ./...`, real-PG auth/retention, real-Redis limiter, expanded E2E |
| P0-10 | Minimal CI | **partial, unverified** | workflow updated with Redis/reset/retention jobs; local `actionlint` PASS; remote GitHub execution unverified |
| P0-11 | Email-verification token schema (`003`) | **done, PASS** | hashed single-use tokens |
| P0-12 | Full HTTP → NATS → Mailpit E2E | **done, PASS** | 8.53 s fast P0; expanded 72.04 s RustFS gate (verifier 70.42 s) |
| P0-13 | P0 hardening/acceptance gaps | **done for local P0 scope; production/CI conditions** | F5/F11 implemented; review fixed; retention wiring done; remote CI and production ops limits remain |
| P0-14 | Independent security review | **done, accepted after fixes** | F2/F3/F4/F6/F7/F8/F9/F10 fixed; H1/H2/M1/M2 fixed/verified in `docs/p0-auth-hardening-review.md`; no blocking actual bug |
| P0-15 | RustFS S3 storage migration | **done / dev-verified** | user decision, design, official pin, Compose service/volumes/perms, live `storage-init`, S3 contract, and full-stack test pass; object migration remains a conditional operator action |
| P0-16 | Auth hardening slice (`005` + password reset + mail + retention + F5) | **implemented; locally accepted after review** | 005/auth reset/revocation/mail/F5/retention command PASS; H1/H2/M1/M2 fixed; production limits and remote CI remain |
| P0-17 | Retention deployment wiring | **done, live PASS** | Compose daemon PID 1, PG-only env, 1 CPU/1 GiB/256 PIDs, health dependencies, SIGTERM exit 0; one-shot marker deletion and re-run no-op PASS |

## P1 first-slice acceptance (local scope)

`docs/p1-core-contracts.md` is the approved/corrected contract; `docs/p1-security-review.md` is green and accepts
the defined local first slice. `docs/p1-integration-verification.md` remains the earlier verifier snapshot
(41.14/123.69 s HTTP, 12.4 s browser, "review running"); the final review's 43.21 s HTTP and 12.1/12.6 s browser
run supersede those timings for acceptance while the earlier figures stay as history. The accepted flow is Board →
TASKS Module → FLAG Task → individual join → submit flag → verdict/scoreboard/history, with scoped RBAC and Vue UI
over `/api/v2`.

**Accepted definition (exact):** PRIVATE boards, INDIVIDUAL participation, OPEN/CLOSED registration, TASKS modules,
FLAG tasks, TEXT submission policy with **AUTOMATIC** checking, **16 accepted answers maximum**, **33 existing
board routes + 6 additive RBAC routes**. Not accepted/implemented: TEAM or public participation, MANUAL checking,
INSTANCE tasks, Audience/access groups, file submissions, the full 153-operation API, plugins, or runtime
deployment.

| Item | Status | Evidence |
|---|---|---|
| P1 contracts/permissions/006/Go/frontend signatures | **done** | approved corrected contract; no parallel API |
| OpenAPI RBAC extension + P1 response schema | **done** | 115/159/358 at P1 acceptance (current tree 142/193/399 after remaining schema); 6 new operations, 9 new models, 14 modified models; generated |
| Migration `006` | **done, PASS** | real-PG FK/constraint/unique/down-up; DB at version 6 |
| `internal/authorization` live authorizer + role CRUD/audit | **done for first-slice 6 routes** | real-PG + HTTP; P1-03/03R transactional fresh-clock checks; broader 4B RBAC future |
| `internal/boards` domain 33 routes | **done; accepted** | real-PG flow/idempotency/scoped security; P1-02/04/05 + L2/L3 verified |
| `internal/boards/http` + auth adapter + generated models | **done; accepted** | six flat mappers; canonical JSON/Validate pass; no mapping handoff remains |
| Vue 3 UI (`frontend/**`) | **done for first slice** | Bun 8 files/39 tests, typecheck/build; Docker profile browser 12.1/12.6 s desktop+phone |
| P1 schema contract test | **PASS** | `internal/contracttests/p1_schema_test.go` validates six canonical responses |
| P1 end-to-end acceptance | **PASS — local first slice** | HTTP 43.21 s; browser 12.1 s test / 12.6 s total; no workaround |
| P1 security fixes | **all fixed and verified** | P1-01, P1-02, P1-03/03R, P1-04, P1-05, L2, L3 |
| P1 independent security review | **GREEN** | `docs/p1-security-review.md` |
| Remote CI | **unverified** | no push/commit authorized; not a current code bug |

Residual conditions (documented, non-blocking): `submission.read` audit is written after the read and is not part
of a mutation transaction — no score/replay mutation depends on it; ListModules exposes only the approved minimal
UPCOMING metadata (uuid/name/type/status/schedule, never description/task content); remote CI has not run on
GitHub-hosted runners.

**Changed components:** migration `006_p1_core.sql`; `internal/authorization/**`; `internal/boards/**` (domain,
PostgreSQL store, service, HTTP); `internal/httpapi/auth.go` shared adapter; `cmd/backend/routes_boards.go` wiring;
additive `docs/swagger.yaml` operations/models under `/api/v2`; `frontend/**`; root `e2e/**`; `frontend` Compose
profile. No parallel API/version and no hand-edited generated model.

**Rerunnable acceptance commands:**

```bash
ACTFB_P1_INTEGRATION=1 go test ./internal/integration -run TestP1CoreIntegration -v -count=1 -timeout 35m
E2E_KEEP=1 ./e2e/run-e2e.sh
cd frontend && bun run test && bun run typecheck && bun run build
go test ./... -count=1 && go vet ./... && go build ./... && go test -race ./... -count=1
go test ./internal/contracttests -v
```

**Next slice (dependency order):** complete the remaining P1 policy surface before P2 — TEAM/public/INVITE_ONLY
participation with Audience/access groups, then MANUAL review, then task file drafts/files; keep runtime/provider
integration as adapters behind contracts rather than hardcoding a provider. INSTANCE tasks land with the P2
runtime, then the plugin system. Do not mark the whole project complete or production-ready.

**Remaining schema implementation (2026-11-14):** `007_p1_teams_access.sql`, `008_p1_files_manual.sql`,
`009_deployment_runtime.sql`, `010_plugins.sql`, `011_attack_defense.sql`, `012_runtime_security.sql`,
`013_manual_text.sql`, `014_plugin_trusted_js.sql`, `015_plugin_private_identities.sql`, and
`016_instance_text.sql` are implemented as additive Goose migrations. Real-PostgreSQL `TestMigrationsRemainingStages` PASS covers backfill, constraints, down/up,
idempotent re-up, and preservation of seeded P0/P1 rows. At that 2026-11-13 snapshot `docs/swagger.yaml` had
143 paths / 194 operations / 401 definitions; `swagger generate model` is checksum-reproducible and all 401
model files were present. The current contract inventory (after the organizer UX pass) is in
`docs/organizer-ux-verification.md` ("Inventory"): **205 operations across 152 paths**. The worker/runtime packages are implemented (`cmd/events-dispatcher`, `cmd/file-scanner`,
`cmd/instance-worker`, `cmd/ad-worker`, `cmd/plugin-runner`, `cmd/retention`, `cmd/storage-init`); the remaining
limits are external provider credentials and production-only controls, not missing worker code. Details:
`docs/remaining-schema.md`.

**Backend admin CLI (2026-11-17):** `017_admin_cli_audit.sql` is the only schema addition: it allows
`audit_events.actor_user_id` to be NULL for external-operator CLI audit rows. The existing backend binary now
implements `admin create/list/promote/demote/reset-password` before HTTP/worker bootstrap. Real-PostgreSQL tests
cover email-verified create plus HTTP login, duplicate handling, role retention/idempotency, last-enabled-admin
races between CLI and the HTTP access service, password-reset session/JWT invalidation, transactional audit
rollback, and secret-free audit details. Design/checklist: `docs/superpowers/specs/2026-11-17-admin-cli-design.md`.
Operator guide: `docs/admin-cli.md`.

**P0 context:** locally accepted, remote CI unverified; P1 does not inherit an “all project complete” claim.

## Remaining stages — master roadmap (2026-11-13)

The bounded cross-package contract is `docs/remaining-stages-contracts.md`. That file freezes the remaining P1
surface, migrations `007`–`011`, the new DeploymentTemplate/Plugin resources, and the exact Go interfaces.
Implementation may start only against those interfaces; schema/Swagger is edited by one owner at a time.

| Stage | Scope | Depends on | Exit gate |
|---|---|---|---|
| **P1R — finish P1** | TEAM participation and team scoring, PUBLIC and INVITE_ONLY registration, Board access groups, Audiences, MANUAL tasks/review + durable text, task file drafts/presign/complete, negative file tests | migration `007`+`008`, authorization/access + boards + files workers | team board end-to-end score by `TEAM` subject without double scoring; public board visible/joinable; invite-only code works; audience gates module; MANUAL review awards task points; file draft finalization is atomic and IDOR-safe |
| **P2 — deployment templates + Docker** | `DeploymentTemplate` draft/validate/preview/publish/versions/bind, immutable versions, CONTAINER worker with Docker, TTL/reset/destroy/reconcile | migration `009`, deployment/runtime + template UI owner | one published CONTAINER manifest runs via Docker, endpoint/TTL visible, reset produces a clean instance, destroy/TTL removes all resources; no orphan after worker kill |
| **P3 — VM/Pentest** | Generic VM kind with Proxmox driver, Pentest binding/report, alternative drivers where a real endpoint exists | P2 contract, migration `009` remainder, real Proxmox endpoint | one VM manifest runs via Proxmox; swapping to KubeVirt needs no common-manifest change; mixed VM+CONTAINER rejected until safe networking exists |
| **P4 — Attack+Defense** | Git integrations, repository assignments, signed webhooks, durable runs, isolated exploit/patch checker | migration `011`, real Git provider endpoint | each push produces one logical run even on redelivery; sandbox has no host socket/secrets; exploit and patch verdicts are separate |
| **P5 — installable plugins** | PluginManager, HTTP Plugin API v1, filesystem install, OCI/exec runner, iframe UI, central Authorize/proxy, two external examples | migration `010`, plugin worker + UI owner | `example.hello` and `example.score_events` install/enable after the core binaries/frontend are built, with no Go/Vite rebuild; plugin crash leaves core healthy; event replay dedupes |

**Frozen migration ownership (one schema owner, later):** `007_p1_teams_access.sql`, `008_p1_files_manual.sql`,
`009_deployment_runtime.sql`, `010_plugins.sql`, `011_attack_defense.sql`, `012_runtime_security.sql`, `013_manual_text.sql`. No other worker edits `migrations/**`,
`docs/swagger.yaml`, or `internal/generated/openapi/**`. `006` is applied and is never edited; all schema work is
additive. `014+` requires new approval. Exact tables, backfills and compatibility rules are in
`docs/remaining-stages-contracts.md` §2–§4 and `docs/remaining-schema.md`.

**Schema state (2026-11-13):** migrations `007`–`013` are implemented and PASS on real PostgreSQL (backfill,
constraints, down/up, idempotent re-up, seeded P0/P1 rows preserved); at that date `docs/swagger.yaml` had
**143 paths / 194 operations / 401 definitions**; generated models are reproducible with `swagger v0.36.7` and
all 401 models were present. The current inventory is **205 operations across 152 paths**, see
`docs/organizer-ux-verification.md`. The P1R/P2/P3/P4/P5 worker packages are implemented (`cmd/events-dispatcher`,
`cmd/file-scanner`, `cmd/instance-worker`, `cmd/ad-worker`, `cmd/plugin-runner`, `cmd/retention`,
`cmd/storage-init`); external provider credentials remain the blocker for non-Docker acceptance.

**Parallel write ownership (non-overlapping):**

| Lane | Owns | Must not edit |
|---|---|---|
| Schema/Swagger | `migrations/007..013`, `docs/swagger.yaml`, `internal/generated/openapi/**`, schema contract tests | product packages, frontend |
| Identity/access/authz | `internal/authorization/**` (additive registry/grants/participant matrix), `internal/access/**` | `internal/boards/**`, schema |
| Boards/P1 domain | `internal/boards/**`, `internal/boards/http/**`, TEAM/MANUAL integration, file-finalize call | authorization/access internals, schema |
| Files | `internal/files/**` (service + HTTP), object verification/clean callback | boards domain, schema |
| Deployment/runtime | `internal/deployment/**`, `internal/runtime/**`, Docker driver, deployment HTTP | boards/frontend |
| Plugins | `internal/plugins/**`, `cmd/plugin-runner` if needed, `examples/plugins/**` | core authorization internals, frontend shell |
| Frontend | `frontend/**` all phases, sequential one owner | Go packages |
| Boot/integration | `cmd/backend/**`, `internal/httpapi/**`, `docker-compose.dev.yaml`, `internal/integration/**`, `e2e/**`, after interfaces/constructors are frozen | feature packages |

**External tooling inventory (read-only, 2026-11-13):** Go `1.27.3`, Docker `29.9.3` (socket present), Podman
`6.1.4`, Bun `1.4.4`, Git `2.56.0`, protoc `36.1`, psql `18.6`, swagger `v0.36.7`, actionlint available via the
cached `go run` module. No Proxmox/KubeVirt/Kubernetes/GitLab/GitHub/Gitea provider credentials are present in the
environment; a kubeconfig file exists but was not read or validated for aCTFb, and no real provider endpoint is
configured. Real Proxmox/K8s/Git acceptance is therefore **blocked**; contract/fake-driver tests are allowed, fake
success adapters are not.

**Dispatch order:** main approves `docs/remaining-stages-contracts.md`; schema/Swagger owner lands `007`+`008` and
the shared models first; identity/access, boards and files workers then run in parallel on disjoint files; boot
wiring follows; UI implements after the HTTP shapes are stable; integration evidence closes P1R. P2 template and P5
plugin contract work may start in parallel once `009`/`010` declarations are frozen, but their migrations/models
merge only through the single schema owner.

**Not claimed:** this roadmap is not implementation evidence, not full P1, not the 153-operation API, not
production, and not plugin/runtime completion. Existing core remains partial until each stage gate has real
evidence. This task wrote only `docs/implementation-plan.md` and `docs/remaining-stages-contracts.md`; no product
code, Swagger, generated model, migration/DDL, test, CI, `go.mod`, Compose, or e2e file was changed, and no commit
or staging was performed.

### RustFS migration checklist (docs-only status reconciliation)

This checklist separates what is decided and present from what is actually verified. “Pending” is deliberate; no
row may be upgraded to done without a persisted artifact or report.

| Item | Status | Evidence / gate |
|---|---|---|
| User explicitly chose RustFS; prior MinIO requirement superseded | **done** | direct user decision, 2026-11-12; recorded here and in `docs/rustfs-migration.md` |
| Scope frozen: S3 compatibility only, no public API change | **done (design)** | `internal/config/s3.go` endpoint contract and `internal/platform/s3/s3.go` client remain generic; no Swagger/domain change |
| Short design + rollout document | **done** | `docs/rustfs-migration.md` |
| Official RustFS image pinned and provenance validated | **done** | `docker-compose.dev.yaml` pins `rustfs/rustfs:1.0.5@sha256:b81d16a90ee25bd9511280127ca1471788c6e874cf0f0da759645f46b2dc1d74`; S3 and full-stack reports confirm the same tag/index digest, no fork |
| Compose `rustfs` service on 9000 API / 9001 console | **done, PASS** | full canonical Compose run used `/data`, loopback 9000/9001, `/health`, and non-root UID 10001 |
| `rustfs-data` and `rustfs-logs` volumes; never reuse MinIO disk | **done, PASS** | `rustfs-perms` chowns only the new data/log volumes; full-stack test verified `rustfs-logs` ownership `10001:10001` and non-root write |
| Go SDK `cmd/storage-init` replaces `mc` bucket init | **done, PASS** | live first run and rerun both exit 0, private probe `403`, idempotent bucket init; unsafe endpoint forms/virtual style rejected; 409 recheck; probe cleanup on failure |
| Remove `minio`/`minio-init` services and `mc` images | **done** | legacy services gone; `.env.example` uses `RUSTFS_*`; no MinIO blocker is current |
| Non-default secrets and production secret practices | **partial / dev scope** | `.env.example` has local-dev placeholders plus `openssl` generation guidance; full-stack test generated ephemeral secrets and scanned logs. Production TLS/least-privilege IAM/rotation remain out of scope |
| Full Compose with RustFS | **done, PASS** | earlier `TestRustFSFullStackIntegration` 32.69 s; expanded auth-hardening final acceptance rerun 72.04 s (verifier 70.42 s); S3 subprocess 2.12 s; auth/email/refresh/logout/replay, reset/disabled-reset/SMTP-without-verification/retention-daemon/Redis, readiness, volume isolation, secret scan |
| Live RustFS S3 verification (private bucket, presign, anonymous deny) | **done, PASS** | `docs/rustfs-s3-verification.md` and full-stack subprocess: product client unchanged, private bucket, presign GET/PUT, tamper/expiry rejection |
| Independent RustFS review | **done, PASS** | R1/R2 fixed and verified; R3 documentation drift reconciled; full-stack not blocked |
| CI RustFS job | **partial / local PASS** | `rustfs-integration` job added; local `actionlint` PASS; remote GitHub-hosted execution unverified |
| Existing-object migration/copy | **not started — conditional operator action** | not a code blocker; never automatic, requires S3-level inventory/copy/verification and explicit operator approval. Existing volumes were untouched and data was not assumed empty |
| Old storage volumes retained | **done (policy)** | no MinIO/RustFS volume was deleted or reused by this work |
| Historical MinIO claims reconciled | **done (allowed docs)** | labeled historical/superseded; RustFS is the current verified provider |

**Acceptance statement:** core P0 functionality and the expanded full Compose gate with RustFS are verified, and
the auth-hardening slice is **locally accepted after independent review fixes**. H1/H2/M1/M2 are fixed/verified;
retention Compose/daemon wiring is done/live-tested. Completion is **not** whole-product production acceptance:
remote CI is unverified, and production requires the Redis limiter for multi-instance, explicit
`allowed_origins`, TLS `secure_cookies=true`, actual trusted-proxy CIDRs, and least-privileged PostgreSQL/S3
roles. Reset responses are anti-enumeration in shape, not timing-constant. Pre-005 access tokens without a `ver`
claim remain valid until normal expiry (version 0 compatibility) unless a password mutation increments the
version. P1 first slice is **ACCEPTED for the defined local scope**: scoped RBAC 6 additive routes; 33 board routes;
Vue UI; P1-01..P1-05 + L2/L3 fixed/verified; P1 HTTP 43.21 s and browser 12.1/12.6 s. It is not full P1/all 153
operations and not production/UI/runtime completeness. `submission.read` post-read audit remains a documented
non-blocking residual, and remote CI is unverified (delivery condition, not a code bug). Broader 4B
template/instance/extension RBAC, TEAM/public/MANUAL/INSTANCE, Audience/access groups/files, P2, plugins, and
runtime drivers remain missing. Do not describe the whole project as complete or production-accepted.

## Migration audit and policy

`migrations/001_init.sql` was invalid from `9bb19ff` and never applied to the audited local dev database: a
read-only copy of `actfb_postgres-data` had no `goose_db_version` and no `public` tables. It was therefore safe
to repair before first successful application. Policy: never rewrite an applied migration on a shared or
production database; use a new additive migration. `002`, `003`, `004`, and `005` are additive. The real
`actfb_postgres-data` volume was not modified by this work.

### Auth/session contracts

- `002`: `users.created_at/disabled/roles` (global `user`/`admin` only), `auth_sessions` with hashed refresh
  token, expiry/revocation timestamps, FK cascade, unique token hash, and active-session indexes.
- `003`: `auth_email_verifications` with hashed single-use token, expiry, `used_at`, FK cascade, unique token
  hash, and user/expiry indexes.
- `004`: `auth_sessions.family_id` (backfilled to `id`, then `NOT NULL`), nullable `revoked_reason`
  (`legacy` backfilled for existing revoked rows), and `auth_sessions_family_id_idx`. New sessions must set a
  random family; rotation must inherit it; reasons are `rotated`/`logout`/`password_change`/`reuse`/`legacy`.
  004 down drops only its columns/index and preserves existing session rows. 002 is not rewritten.
- `005` **(implemented, tested)**: `users.auth_version BIGINT NOT NULL DEFAULT 0 CHECK (>=0)` and
  `auth_password_resets` with hashed single-use token, expiry, `used_at`, FK cascade, unique hash, and
  user/expiry indexes. Existing users backfill to 0; down preserves users and drops only the new table/column.
  Exact service/HTTP/mail/retention contracts: `docs/p0-auth-hardening-plan.md`.
- Store only token hashes; never log passwords, access/refresh tokens, verification tokens, or reset tokens.
- Scoped Board/Module roles remain out of these global-role columns and are still unimplemented.

## Remaining P0 gaps / conditional completion

1. **Auth-hardening review:** `docs/p0-auth-hardening-review.md` is **complete and locally accepted after
   fixes**. H1 disabled-reset denial, H2 mail-runtime gating, M1 exact-case buckets, and M2 user→family logout
   order are fixed/verified; no blocking actual bug remains. The earlier review's F2/F3/F4/F6/F7/F8/F9/F10/F12
   fixes remain verified.
2. **Retention deployment wiring:** **done and live-verified** — Compose retention daemon PID 1, PG-only env,
   1 CPU/1 GiB/256 PIDs, health dependencies, graceful SIGTERM exit 0, one-shot delete-3/preserve-active and
   re-run no-op. Production scheduling beyond Compose remains an operator decision.
3. **Remote CI:** `.github/workflows/go.yml` includes Redis, expanded auth/reset/retention tests, and the
   `rustfs-integration` job; local `actionlint` PASS. GitHub-hosted execution is unverified because no
   push/commit/staging was requested.
4. **Production rate-limit/proxy/cookie posture:** F5 is implemented (atomic Redis limiter, trusted-CIDR XFF,
   outage behavior), but production with multiple backend instances **requires** `AUTH_RATE_LIMIT_BACKEND=redis`.
   Operators must set actual trusted-proxy deployment CIDRs, explicit `allowed_origins`, and TLS
   `secure_cookies=true`; a real external reverse-proxy hop remains a residual integration test gap. Memory
   limiter remains legacy/single-process. Reset anti-enumeration is response-shape only, not timing-constant.
   Pre-005 access tokens without a `ver` claim remain valid until normal expiry (version 0 compatibility).
5. **Production data/credentials scope:** RustFS dev image/pin, S3 contract, storage-init, and full Compose are
   verified. Production TLS, least-privileged PostgreSQL and S3 roles, credential rotation, public
   DNS/virtual-host style, and multipart/versioning/lifecycle remain operator actions/out of scope. Existing-object
   migration is a conditional operator action; no data is assumed empty, copied, or deleted automatically. The
   optional noncanonical fork is not accepted.
6. **P1 status/next slice:** the P1 first slice is **accepted for its defined local scope** (PRIVATE/INDIVIDUAL/
   OPEN/CLOSED/TASKS/FLAG/TEXT/AUTOMATIC, 16 answers max, 33 routes + 6 RBAC). All review findings are fixed and
   verified; `submission.read` post-read audit and unverified remote CI are the only documented residuals. The
   frozen remaining plan is `docs/remaining-stages-contracts.md` (schema `007`–`011` already implemented): P1R (TEAM/PUBLIC/INVITE_ONLY, audiences/access
   groups, MANUAL, files), P2 (templates + Docker), P3 (generic VM/Proxmox/Pentest), P4 (A+D Git/checker), P5
   (installable plugins). INSTANCE tasks land with P2 runtime, not P1R. Do not hardcode a runtime provider.

No remaining item above re-lists password reset, immediate access-token revocation, F5 code, or F11 command work
as missing; those are implemented and tested. Completion remains conditional on the items above.

## Ownership and evidence provenance

Work was partitioned by file scope, not by a single monolithic author:

| Area | Representative files |
|---|---|
| Bootstrap/lifecycle/config | `cmd/backend/**`, `internal/httpapi/**`, `internal/config/**`, dev Compose |
| Auth/session/email verification | `internal/users/**`, `internal/platform/crypto/**` |
| Auth hardening slice (`005`) | `migrations/005_auth_password_resets.sql`, `internal/platform/postgres/migrate_test.go`, `docs/p0-auth-hardening-plan.md`; auth/mail/retention/F5 workers delivered separate code scopes |
| Auth-hardening verification | `internal/integration/**`, `docs/p0-auth-hardening-verification.md` (PASS, final 70.42 s; independent acceptance rerun 72.04 s) |
| Auth-hardening security review | `docs/p0-auth-hardening-review.md` (complete; H1/H2/M1/M2 fixed/verified) |
| P1 contracts | `docs/p1-core-contracts.md` (approved; first slice accepted) |
| P1 first slice delivered | migration `migrations/006_*`; RBAC `internal/authorization/**`; domain `internal/boards/**`; HTTP `internal/boards/http/**` + `cmd/backend/routes_boards.go`; frontend `frontend/**` |
| Remaining-stages contract | `docs/remaining-stages-contracts.md` (frozen interfaces, `007`–`011`, route/model inventory) |
| Notification/NATS/SMTP | `internal/notifications/**`, `internal/users/nats/**`, `email_templates/**` |
| Migration validation/docs | `migrations/**`, `internal/platform/postgres/migrate_test.go`, this plan/runbook |
| RustFS infra/compose/storage-init | `docker-compose.dev.yaml`, `cmd/storage-init/**`, `docs/rustfs-migration.md` (design/rollout) |
| RustFS S3 verification | `internal/platform/s3/rustfs_contract_test.go`, `internal/platform/s3/s3_test.go`, and `docs/rustfs-s3-verification.md` (test worker-owned; PASS) |
| RustFS full-stack verification/CI | `internal/integration/**` (`TestRustFSFullStackIntegration`), `.github/workflows/go.yml`, `docs/rustfs-fullstack-verification.md` (earlier PASS 32.69 s; expanded final acceptance rerun 72.04 s, verifier 70.42 s) |
| Independent integration verification | `internal/integration/**`, `docs/p0-verification.md` |

**Repository state:** many working-tree files remain untracked/unmerged because no commit or staging was
requested. This is a delivery-state fact, **not a functional P0 blocker**; the verified tests ran against the
working tree. No staging was performed by this review. `.env` and `.env.*` are now ignored with `.env.example`
still trackable; no secrets are staged. The final RustFS acceptance review ran fresh full gates and the opt-in
full-stack test; docs only were updated for status reconciliation.

DeepSeek is configured, and the runtime self-reports **BobrSeek v4.1 Flash** via
`bobr-cli-proxy/ali/deepseek-v4.1-flash` across the five initial worker slices and the independent verifier
session `ses_e30a3e0deffen3bhuIVyN6o7M4`. Model/provider identity is runtime metadata self-reported by the
harness; it is **not** a cryptographic attestation of the provider or model. The main agent owns contracts,
merges, and final acceptance.

## Verification commands

```bash
go test ./... -count=1
go vet ./...
go build ./...
go test -race ./... -count=1

# isolated-schema migration tests (001–013; 004/005/006/007–013 backfill and down/up)
ACTFB_TEST_POSTGRES_DSN='postgres://actfb:<password>@127.0.0.1:<free-port>/actfb?sslmode=disable' \
  go test ./internal/platform/postgres -run 'TestMigrationsCleanSchema|TestMigrationsRemainingStages' -v -count=1

# opt-in real E2E (Docker + Go required; isolated Compose project, generated secrets)
ACTFB_P0_INTEGRATION=1 \
  go test ./internal/integration -run TestP0AuthEmailIntegration -v -count=1 -timeout 10m

# expanded full RustFS Compose + reset/auth-version/retention/Redis checks
ACTFB_RUSTFS_INTEGRATION=1 \
  go test ./internal/integration -run TestRustFSFullStackIntegration -v -count=1 -timeout 35m

# real PostgreSQL auth/reset/stale-token + retention
ACTFB_TEST_DATABASE_URL='postgres://actfb:<password>@127.0.0.1:<free-port>/actfb?sslmode=disable' \
  go test ./internal/users/... -run 'TestPostgres' -v -count=1
ACTFB_TEST_POSTGRES_DSN='postgres://actfb:<password>@127.0.0.1:<free-port>/actfb?sslmode=disable' \
  go test ./internal/authretention -run 'TestRun' -v -count=1

# real Redis limiter/client
ACTFB_TEST_REDIS_ADDR='127.0.0.1:6379' \
  go test ./internal/platform/ratelimit ./internal/platform/redis -count=1 -v

# Swagger contract/generator (v0.36.7)
swagger validate docs/swagger.yaml
swagger generate model -f docs/swagger.yaml -t ./internal/generated/openapi

# schema contract tests (P1 six + remaining models)
go test ./internal/contracttests -v -count=1

# workflow lint
actionlint .github/workflows/go.yml

# fast S3 client contract against a running RustFS API
export ACTFB_TEST_S3_ENDPOINT="http://127.0.0.1:9000"
export ACTFB_TEST_S3_PRESIGN_ENDPOINT="http://localhost:9000"
export ACTFB_TEST_S3_ACCESS_KEY_ID="<generated-access-key>"
export ACTFB_TEST_S3_SECRET_ACCESS_KEY="<generated-secret-key>"
export ACTFB_TEST_S3_REGION="us-east-1"
export ACTFB_TEST_S3_ADDRESSING_STYLE="path"
go test ./internal/platform/s3 -run '^TestRustFS_S3Contract$' -v -count=1
```

Disposable PostgreSQL/Redis must be isolated and test-owned. Do not assume a public schema version on the
long-lived `actfb-p0-migtest-pg` container; migration/retention/auth tests use isolated `actfb_test_*` schemas.
Never point destructive tests at `actfb_postgres-data`. The expanded full Compose run applies migrations 001–005
to a fresh database.

See `docs/p0-runbook.md` for concise migration/dev sequences, `docs/p0-auth-hardening-verification.md` for the
expanded evidence, `docs/p0-auth-hardening-plan.md` for contracts/status,
`docs/p0-review.md` for the prior P0 acceptance disposition, and `docs/rustfs-fullstack-verification.md` for the
earlier RustFS full-stack evidence.

## Packaging and GHCR slice (2026-11-14)

Status: **implemented, locally verified, and published to public GHCR packages from commit `29227d7`**.
Actions run `43638812660` passed all four jobs; ten separate backend/frontend/worker images publish `latest`
plus immutable `sha-*` tags that resolve to the same digests and pull anonymously. The review fixes cover
trusted-proxy scoping, exact public origin handling, the non-root plugin root, per-profile env documentation,
and per-worker PostgreSQL role overrides. Production now runs one process per worker image.
Scope: root README, production Dockerfiles/runtime contracts, production Compose, four-job Actions pipeline, and
GHCR publication. No product-domain behavior was changed.

- `README.md` is the deployment landing page and carries the download/configure/start/update flow;
  `docs/configuration.md` is the full grouped `ENV | YAML | Short description | Default` reference;
  `docs/production.md` owns advanced TLS/profiles/roles/backup/rollback/isolation guidance; `deploy/README.md`
  is the short operator file index.
- `Dockerfile` builds independent backend/worker targets; each worker image copies only its own binary and
  required files. `frontend/Dockerfile` and `frontend/nginx.conf` build and serve the SPA with `/healthz` and
  `/api/` proxy. `docker-bake.hcl` publishes all ten images from one bake step.
- The `deploy/` bundle (`compose.yaml`, `config.yaml`, `.env.example`, `realip.conf`) keeps app settings/secrets in `config.yaml` and
  datasource/Docker values in `.env`; it mounts `config.yaml` read-only at `/app/config.yaml`.
- `.github/workflows/go.yml` has the approved four jobs: `backend` and `frontend` quality, serial `integration`
  with the existing critical coverage plus container smoke, and main/manual-main-only `publish`.
- `docs/ghcr-verification.md` holds measured image digests, sizes, and public-pull evidence after publication.
- Review fixes make `web_app.allowed_origins` mandatory, scope trusted proxies to the dedicated `actfb-proxy`
  subnet, preserve the public Host port, overwrite client-supplied XFF, and provide a non-root `plugins-data`
  volume at `/app/plugins`. C1/C2/I1 runtime checks are described in `docs/ghcr-verification.md`.
## Organizer UX pass (2026-11-22)

Approved frozen design: `docs/superpowers/specs/2026-11-22-organizer-ux-design.md`; plan:
`docs/superpowers/plans/2026-11-22-organizer-ux.md`; evidence: `docs/organizer-ux-verification.md`.

Implemented in this pass (additive; `/api/v2` unchanged, migration `018` is the only new schema):

- **Public landing**: singleton `site_settings`, `GET /api/v2/site` (anonymous whitelist) and
  `GET/PATCH /api/v2/admin/site` (live global admin, transactional audit). Vue landing page and
  Admin → Site Write/Preview editor; `marked` + DOMPurify with raw HTML escaping and URL protocol
  allowlisting. Default intro is seeded, editable, and not a hardcoded page.
- **Health log noise**: successful `/health`, `/ready` and `/healthz` access-log entries are hidden;
  non-2xx readiness/errors and lookalike routes remain logged. Nginx `location = /healthz`
  already had `access_log off`.
- **User picker**: global `GET /api/v2/admin/user-search` and board-scoped
  `GET /api/v2/admin/boards/{boardUuid}/user-search` with an explicit `scope`: `PARTICIPANTS`
  (default) returns only current board participants, `DIRECTORY` returns the user table and
  requires `board.participants.manage` or `board.staff.manage` (an audience-only manager is
  refused). Literal wildcard escaping, UUID exact/prefix and bounded pagination. Real
  access-group member list/add/remove endpoints. One reusable `SearchPicker` with debounce,
  stale-request cancellation (including on a context switch), keyboard navigation and disabled
  duplicates; wired into access groups, board participants, staff grants, admin team members,
  audience user membership and team audience membership (teams via the board team search, which
  excludes empty teams). Captains get a captain-scoped eligible-roster search that never returns
  email addresses.
- **Board access**: additive `accessMode` projection (`PUBLIC`/`AUDIENCE`/`INVITE`/`LEGACY`) on
  Board/AdminBoard and create/update. The mapping is exact: PUBLIC = PUBLIC+OPEN+no groups,
  AUDIENCE = PRIVATE+OPEN+>=1 group, INVITE = PRIVATE+INVITE_ONLY+no groups; every other
  combination (including PRIVATE+INVITE_ONLY+groups and CLOSED) stays LEGACY. The projection is
  derived from a count column on every list/detail read, so it is correct after a reload without
  loading or exposing group identifiers. A canonical `accessMode`-only PATCH persists the
  normalized gate. Legacy boards are never auto-converted: a name/date save preserves the gate and
  sends no canonical mode, and an explicit mode change asks for confirmation first. One
  three-option control replaces the visible visibility/registration controls.
- **Module format**: new TASKS modules require exactly one task type; ATTACK_DEFENSE keeps its
  native EXPLOIT+PATCH workflow and PENTEST its report type. Existing mixed TASKS modules are
  preserved and flagged `legacyMixed`; the editor opens on "Keep current mixed types" so an
  unrelated save never narrows them, and only an explicit choice resolves them. An installed
  EXTENSION module is shown read-only as `Extension: <key> (unavailable)` and keeps its stored
  type, key and task types on an unrelated save. Single format dropdown with friendly labels.
- **Task editor/view**: inherited format (no type selector for normal modules), Markdown
  Write/Preview, friendly text/files choice with MiB limits, draft-first default with an explicit
  per-task Publish control, actionable empty/error state. The INSTANCE parameter form is built
  from the approved immutable template's published-manifest `parameters` projection (typed
  string/int/bool/choice/textarea; secret defaults masked, secret inputs always blank), works even
  when the allowlist `parametersPolicy` is empty, and shows an actionable operator error when a
  non-empty `parametersPolicy` restriction is present instead of pretending the form works. Task
  view is a full page with breadcrumb, sanitized Markdown, friendly attachments, INSTANCE panel
  plus the manual report form, state-specific messages, staff-only edit link and history below
  content.

Verification for this pass (including the independent-review fixes) is in
`docs/organizer-ux-verification.md` and `docs/organizer-ux-review-fixes.md`: full Go build/vet/test,
real-PostgreSQL packages, frontend unit/typecheck/build, and the full real-browser Docker suite.

**Delivered:** the reviewed range was pushed to `main` at `511e03916d48e11ef5bcf3b9655504ea7bd5451e`;
the 4-job Actions run is green and all ten GHCR images are published and verified (public, `latest` +
immutable `sha-<sha>`, `linux/amd64`). The published backend CLI and the published frontend landing/admin
Markdown path were exercised in a cleanroom against real PostgreSQL. Evidence:
`docs/ghcr-verification.md`, `docs/admin-cli.md`, `docs/organizer-ux-verification.md`.

Remaining limits:

- Legacy mixed TASKS modules are preserved, not bulk-converted; resolution still refuses to drop a
  type that existing tasks use.
- A non-empty allowlist `parametersPolicy` is still rejected by the binder (it has no supported
  schema); the UI surfaces that as an operator error.
- External GHCR publication/CI is **closed** for this range: the reviewed push, the 4-job CI run and
  the ten public images are verified, including the published-image admin CLI.

## 2026-11-25 admin read, default-profile catalog, and code-only enrollment

Three bounded slices, implemented locally against real PostgreSQL 18 and a real browser. Not pushed: the
independent main review gate is still pending.

1. **Admin/staff module and task read without joining** — `docs/admin-module-template-fixes.md` (BUG 1).
   `GET /modules/{id}` returned 200 while `GET /modules/{id}/tasks` returned 403 `BOARD_ACCESS_DENIED` for a
   non-participant global admin, because `ListTasks`/`GetTask` had no staff branch. One explicit read-scope
   resolver now distinguishes participant reads from staff preview reads, keeps the participant projection
   (no hashes/answers/secret parameters), keeps draft tasks behind `module.tasks.manage`, and keeps
   participant-own submit/history gated by access-group and audience rules without the admin shortcut.
   Status: **implemented; local evidence; CI gate now added** (`c51fe87`, review fixes in this range).
2. **Deployment template catalog with runtime disabled** — same document (BUG 2). The catalog routes were
   only registered when `deployment.enabled` was true, so the default profile got a 404 that the UI reported
   as a load failure. The static driver registry and the catalog are now always built; instances, the NATS
   stream, the credential sealer requirement, bindings and provisioning stay gated. The templates page now
   separates loading, empty `200`, real `403`/`404`/`500` and an explicit `FEATURE_DISABLED` state.
   Status: **implemented; local evidence; CI gate now added** (`f8a5fd7`).
3. **Code-only board enrollment** — `docs/board-code-enrollment.md`. Every self-join now requires a board
   code, including `PUBLIC + OPEN`; public boards remain browsable. Hash-only storage (migration `020`), so
   enrollment needs neither the runtime flag nor a credential key. Admin generate/custom/rotate under live
   `board.update`, one-time reveal, generic invalid-code error, per-user rate limiting, legacy sealed invite
   codes still accepted end to end (canonical route with an exact board hint), optimistic revision CAS,
   `CLOSED` still staff-add only. Status: **implemented; local evidence; CI gate now added; independent review
   fixes applied (B1–B11)**.

Evidence: full `go test -p 1 ./...` with `ACTFB_TEST_POSTGRES_DSN`, `-race` on the changed packages, frontend
typecheck/unit/build, and the default-profile browser run (`e2e/run-default-profile-e2e.sh`, four tests) which
boots the real backend with every optional feature disabled. The independent review report is
`docs/admin-module-join-review.md`; each finding and its disposition is in
`docs/admin-module-join-review-fixes.md`.

**Published:** `main` at `925e45665f8622175e74d84eec2bd7dfcf43b978` (CI run
https://github.com/nrf24l01/aCTFb/actions/runs/45615311019 — Backend quality, Frontend quality, Integration and
Publish images all green). The gated integration job executed the whole real-PostgreSQL package list with the
DSN, the migration backfill/down-up acceptance including the `020` subtest, the isolated P0/P1/RustFS suites,
both browser suites (full-stack and default-profile) and the production packaging/auth/runtime smokes. Ten
`linux/amd64` images carry `latest` plus the immutable `sha-925e456…` tag; digests and the exact verification
split are in `docs/ghcr-verification.md`.

Accepted limits, stated rather than implied: `ListModules` resolves each module's read scope separately (N+1,
correct but not optimised); `internal/authorization/role_auth.go` still evaluates grants through the shared
pool-backed checker inside the role-mutation transaction (pre-existing, same class as the fixed join-code path);
and no local `docker pull`/`docker run` of the new tags was performed because this environment has no Docker
daemon — that behaviour is covered by the CI Docker smokes and the anonymous registry verification.

## 2026-11-25 accessible status colours (local, unpushed)

Status badges now use one semantic mapping (`frontend/src/shared/lib/status.ts`) and one tokenised palette
(`--status-*-ink/surface/border` in `frontend/src/style.css`): green success, cyan active/processing, amber
pending review/attention, rose error, lavender restricted, gray draft/unknown and muted finished/expired/
canceled. Every badge keeps a visible text label next to a decorative `aria-hidden` icon; the pulsing
`running` dot was removed, so no state depends on colour or motion alone. Ink contrast on the tinted surface
measures 5.13:1–8.37:1.

Legacy `tone` values (`ok`, `look`, `blocked`, `broken`, `unknown`, `off`, `running`, `gone`) remain valid for
existing callers. Inline status→tone ternaries in the admin, instance, pentest, AD and file-upload views were
replaced with the shared `statusTone`/`statusLabel` path, which fixes `EXPIRED`/`CANCELED` being rendered as
running and keeps unknown statuses neutral. A real-Chromium pass over the committed test-only fixture
(`frontend/fixtures/status-colors/`, run by `e2e/run-status-colors-visual.sh`) verified all seven tones on
black/card/table surfaces at 1440 px, 375 px and 200 % zoom: 65 badges measured from computed styles, contrast
5.13:1–8.37:1, visible labels, `aria-hidden` icons, no animation, no clipping or horizontal overflow. The
independent review (`docs/status-colors-review.md`) approved the range with minor notes; M3 (token-comment
wording), M6 (precedence tests plus a neutral fallback for unexpected tones) and M8 (`TaskCard` duplicate
"Solved", `TeamPanel` category tone) were applied, plus the final-review nits (`Object.hasOwn` tone lookup
so inherited keys such as `toString` stay neutral, and a harness check that every expected status/alias is
measured). Evidence: `docs/status-colors-verification.md`.

**Published:** `main` at `332fdcb422e9eb35d155c07dd28aee270445f00f`, CI run
https://github.com/nrf24l01/aCTFb/actions/runs/45644672697 — Backend quality, Frontend quality, Integration
and Publish images all green. Local evidence before the push: frontend typecheck, 33 files / 175 unit tests,
production build, and a real-Chromium pass over the committed fixture (65 badges, minimum contrast 5.13:1,
desktop/375 px/200 % zoom). All ten `linux/amd64` images were verified anonymously at `latest` +
`sha-332fdcb…` with matching `org.opencontainers.image.revision`, and the published frontend asset layer
contains the new status tokens. Status: **implemented; published and registry-verified.**

## 2026-11-26 board save 503 and actionable server errors (local, unpushed)

Root cause found and reproduced: `AdminCreateBoard`/`AdminUpdateBoard` still auto-minted the obsolete legacy
**encrypted** invite code on `INVITE` mode, which fails closed when no credential sealer exists. The sealer is
only built when `deployment.credential_key` is set, and that key is only required when deployment, plugins,
A+D or integrations are enabled — so the default profile answered `503 DEPENDENCY_UNAVAILABLE` in ~3 ms. This
contradicted the shipped 020 contract, where enrollment is hash-only and the organizer issues the code
explicitly. Board creation now stores no credential at all; legacy rows are preserved and the deprecated
invite-code routes keep their behaviour.

The second half is observability: adapters write the envelope and return `nil`, so their cause never reached
the only logging point. `internal/httpapi/problem.go` adds a request-scoped, sanitized diagnostic
(`RecordProblem`/`SetOperation`), and the access log now emits exactly one line per request — 5xx at `ERROR`
with `error_code`, `operation`, `dependency`, `cause_code`, `cause` (and `stack` for panics), 4xx at `INFO`
with the stable code only. PostgreSQL failures are reduced to SQLSTATE/table/constraint, and DSNs, JWTs,
bearer tokens and `code=` values are redacted. Trace IDs remain server-generated; the client envelope is
unchanged.

Bounded on purpose: only the board adapter records a cause today. `users`, `files`, `deployment`, `instances`,
`access`, `authorization`, `integrations`, `plugins`, `attackdefense` and `site` inherit the single-line
behaviour and level change but not the cause until their mappers are wired the same way.

Verification: `go build ./...`, `go vet ./...`, `gofmt` clean, `go test ./...` against a native PostgreSQL 18.7
cluster (49 packages ok, one pre-existing failure at `cb056ff`), and
`go test -race ./internal/boards ./internal/boards/http ./internal/httpapi ./internal/authorization ./internal/access`.
Details in `docs/board-save-errors-fix.md`.

Review follow-up (`docs/board-save-errors-review.md`): I1 — the admin UI now treats the canonical Join code
panel as the only automatic code surface, the settings dialog no longer reads the deprecated route, and the
legacy reveal is an explicit advanced action with a neutral no-legacy-code state; covered by component tests
and a default-profile Chromium E2E that creates an INVITE board, generates a code in the panel and has a
participant join with it. I2 — the baseline command, output and the real cause of the single failing package
are recorded in the report; it is a pre-existing fixture/ABAC gap (no `board_participants` row), not a Docker
dependency, and it is not claimed green. M1–M5 (dependency detail, 503 on decrypt failure, frames-only stack,
named audience dependencies, first-cause-wins) are fixed with tests.

Review verdict: **APPROVED** (`docs/board-save-errors-review.md`, appended second verdict at `34829fe`), with
deferred minors that do not block publishing.

Authorized follow-up before publishing: the one failing gate was a real test-fixture gap, not a product defect.
`seedDockerFixture` now inserts the `board_participants` row that a participant-own action requires, so
`TestRealDockerExpiryCleanupAndExtend` runs its physical Docker start/extend/expire lifecycle with the real
authorizer and the real access policy (no fake, no relaxed rule). RED `start: FORBIDDEN: access denied` →
GREEN in 6.25 s with zero leaked containers; the full suite is now **50 packages ok, 0 failures** with the
real DSN.

Status: **implemented, reviewed, approved and published.**

**Published 2026-11-26:** `main` at `7f8ada7556616aa357e0b7e334160c27f876a8f6`, CI run
https://github.com/nrf24l01/aCTFb/actions/runs/45794108851 — Backend quality, Frontend quality, Integration and
Publish images all green (4/4). Ten `linux/amd64` images carry `latest` plus `sha-7f8ada7…`; all ten verified
anonymously with matching `latest`/immutable digests, `linux/amd64` configs and `org.opencontainers.image.revision`
equal to the source commit. The published backend image was additionally checked in an ephemeral container with
no network, read-only rootfs and no database: `admin --help` exits 0 and `/app/migrations` includes
`020_board_join_codes.sql`. Digests, sizes and the exact evidence split are in `docs/ghcr-verification.md`.

Operator action is `docker compose pull && docker compose up -d` in `deploy/`. No migration, `config.yaml` or
`.env` change is required by this range; a deployment arriving from an older image picks up `020` through the
normal boot migration, exactly as before.

Known limitations unchanged and restated: only the board adapter records a request cause (other features keep
the single-line log and the 5xx `ERROR` level but not a cause); the admin legacy invite panel is an explicit
advanced action rather than capability-gated, because legacy credential presence is not in any DTO.

**Rich-text Markdown editor + syntax highlighting (2026-11-26):** status **implemented** —
all three tasks are complete: the safe shared highlighter, the Tiptap editor with Markdown
round-trip and Source fallback, and the four authoring surfaces with reader rendering, browser
gates and CI wiring.

- Spec: `docs/superpowers/specs/2026-11-26-rich-text-editor-design.md`.
- Plan: `docs/superpowers/plans/2026-11-26-rich-text-editor.md`.
- Contract: descriptions stay Markdown strings; `/api/v2`, migrations, `deploy/` and
  `config.yaml` are unchanged.
- Dependencies: `lowlight` 3.3.0, `highlight.js` 11.11.2, the `@tiptap/*` cohort 3.35.0 and
  `marked` **17.0.6** (single copy with `@tiptap/markdown`); `@types/hast` 3.0.5 is dev-only.
  `@tiptap/extension-paragraph` **3.35.0** is now a direct pinned dependency because
  `markdownDocument.ts` imports it directly. No other package moved.
- Authoring surfaces: `BoardSettingsDialog`, `ModuleEditorDialog`, `TaskEditorDialog` and
  `AdminSitePage` use `MarkdownEditorLazy` (`defineAsyncComponent`) in their existing Write tab.
  The existing ids, props, emits, payloads, Write/Preview tabs and previews are unchanged. Each
  submit guard uses `validateDescriptionLength` with 50,000 runes (board/module/task) or 131,072
  runes (site intro) and blocks before the API call.
- Reader surfaces: `BoardPage` and `ModulePage` render the stored description through
  `renderMarkdown` inside the existing `PageHeader` subtitle slot; `TaskPage`, `LandingPage` and all
  three dialog Preview tabs carry `.markdown-body`, so preview and reader match. One shared
  typography block in `src/style.css` restores headings, list markers, blockquote, links, inline
  code, fenced blocks and table borders/padding for both `.markdown-body` and the visual editor;
  the duplicated `LandingPage`/`AdminSitePage` scoped rules were removed. GFM tables are wrapped in
  a generated `.markdown-table-scroll` box. The table is `width: max-content; max-width: 100%` with
  normal word wrapping and an `8em` column floor, so an ordinary prose table wraps inside the
  container while a many-column table keeps its column widths and scrolls locally; links and inline
  code break anywhere. Cell `align` is allowed only on `th`/`td` for `left`/`center`/`right`;
  unaligned `th`/`td` are left, matching the editor. Arbitrary `style`, `class` and event handlers
  remain blocked.
- Validation ownership: each dialog renders exactly one live over-limit message outside the
  Write/Preview tabs (visible on both), passes `show-length-error="false"` to the editor to avoid a
  duplicate alert, and mirrors validity with `aria-invalid`/`aria-describedby`.
- Lazy loading and bundle: public readers import only `renderMarkdown`; the editor chunk is
  fetched on Write-tab use. Built chunks: `MarkdownEditor-*.js` 503.77 kB / **159.06 kB gzip**,
  the async wrapper `MarkdownEditorLazy-*.js` 10.10 kB / 3.49 kB gzip, and the shared reader
  `markdown-*.js` 154.50 kB / 51.39 kB gzip. The 17-id highlighting registry and all editor
  features were kept; the editor chunk remains above the ~150 kB gzip guide and is accepted
  because it is lazy and not on the public path.
- Task 1 evidence: 36 files / 202 tests; `bun run typecheck` and `bun run build` pass; the
  `markdown` chunk was 150.81 kB / 50.52 kB gzip.
- Task 2 evidence: the earlier 295-test snapshot and the 374-test review round are superseded by
  the final combined count below; `bun run typecheck` and `bun run build` pass.
- Task 3 / final evidence (2026-11-26):
  - `cd frontend && bun run test:unit -- --maxWorkers=1` — **42 files / 391 tests passed**.
  - `bun run typecheck` — clean; `bun run build` — passed with the chunks above.
  - `bun run test:e2e -- markdown-render.spec.ts` — **23 tests passed in each project**
    (`chromium` and a 375 px Chromium `phone` project), covering highlighted/escaped code,
    DOMPurify attribute/class removal and a direct sanitiser-hook test, computed reader typography
    (heading size/weight, list markers, blockquote, links, inline code, block spacing), table cell
    borders/padding and column alignment, prose-cell wrapping without a scroll (two and three
    columns) plus long-URL wrapping, local wide-table scrolling with no page overflow, paste
    filtering, source fallback, the visual-override Cancel/Escape path, `Mod-k`, code-point limits
    and toolbar wrapping.
  - `e2e/run-default-profile-e2e.sh` — default-profile suite **5 passed**, then the frontend
    renderer and authoring specs **48 passed** (23 renderer tests × 2 projects + 2 authoring
    projects) against the real native PostgreSQL, real Go backend and real Vite app. The runner sets `ACTFB_E2E=1`, so the
    authoring spec executes rather than skipping. The spec authors board/module/task/site
    content through the real dialogs, verifies exact stored Markdown on reopen, blocks an
    over-limit save, and reads the highlighted content as a participant.
- Review round 1 (`cc73480..2eb68c8`) required changes: the reader `.markdown-body` had no block
  typography, the three dialog Preview tabs lacked the class, no gate measured computed styles, and
  the over-limit message was hidden on Preview and duplicated on Write. All four were fixed
  (`dcfa585`, `21956f9`) and closed by review round 2.
- Review round 2 added I4: reader tables used `width: max-content` without a bound, so an ordinary
  prose cell forced a horizontal scroll (measured 2445 px table in a 1248 px container) while the
  editor wrapped it. Fixed with `max-width: 100%`, normal cell wrapping and an `8em` column floor, so
  prose wraps and only a genuinely over-wide table scrolls (16 columns: 1665 px → local scroll,
  104 px columns). New Chromium gates cover two/three-column prose, long URLs, unaligned `th`/`td`
  and explicit alignment.
- Whole-slice review: **APPROVED** (`docs/rich-text-editor-review.md`, scope `81cdbaa..22f4fd4`),
  committed verbatim. Docs-only clarifications followed (Chromium-132+ scroll-focus hedge, deferred
  roving tabindex/Select tooltips recorded, spec §7 language-drop fallback superseded by the lazy
  159.06 kB gzip ruling, bare-token local-scroll choice documented); no product code changed.
- One harness fix the editor required: `e2e/tests/organizer-ux.spec.ts` had authored raw Markdown
  (`##`, `**`, `<script>`) with `.fill()` into the visual editor, which by design stores literal
  text; both spots now open Source mode first. Plain-text `.fill()` (used by `p1-core.spec.ts`) was
  probed and stores the identical string, so it needs no change.
- **Status: implemented, reviewed, approved and published.** `main` at
  `034329bffd51123d4c5f7a89fa4852d337d1bdbe`; CI run
  https://github.com/nrf24l01/aCTFb/actions/runs/45840313641 — 4/4 jobs green (Backend quality,
  Frontend quality, Integration, Publish images). Ten `linux/amd64` images carry `latest` plus
  `sha-034329b…` with matching anonymous digests; the published frontend assets were executed in
  Chromium to confirm the shipped renderer, `hljs-keyword` highlighting and shared typography.
  Registry digests, sizes and the asset proof are in `docs/ghcr-verification.md`.
- Operator action: `docker compose pull && docker compose up -d` in `deploy/`. No migration,
  `config.yaml` or `.env` change is required by this range; the schema is unchanged from the
  previous publication.
- Remaining limitations: `@tiptap/markdown` is still documented as an early release, so the
  round-trip corpus and Source fallback remain mandatory; sanitisation and selection are proved
  in Chromium (happy-dom cannot exercise DOMPurify/ProseMirror selection); the authoring browser
  gate requires the real backend/PG stack and is not part of the frontend-only job.

**Desktop workspaces and direct authoring (2026-11-26):** status **reviewed, approved and published**
— Tasks 1, 2 and 3 are implemented, locally verified, independently reviewed
(`docs/desktop-workspaces-review.md`) and main has accepted the screenshot set. Published at `5ac573f`:
runs `45909528261` (push) and `45946460043` (warm) are both green 4/4, and GHCR `latest` resolves to
`sha-5ac573f…` for all ten images with digests identical to the immutable tag.

- Spec: `docs/superpowers/specs/2026-11-26-desktop-workspaces-design.md`.
- Plan: `docs/superpowers/plans/2026-11-26-desktop-workspaces.md` (base `0da549e`).
- Verification record: `docs/desktop-workspaces-verification.md`; responsive decisions and the
  actual container thresholds are documented in `docs/frontend.md` under "Desktop workspaces
  (content-width layout)".
- Task 1 scope: `BoardSettingsDialog`, `ModuleEditorDialog`, `TaskEditorDialog`, `AdminSitePage`,
  their four unit test files, `frontend/e2e/rich-text-editor.spec.ts`,
  `frontend/e2e/desktop-workspaces.spec.ts` and narrowly scoped authoring geometry in
  `frontend/src/style.css`.
- Direct authoring: the obsolete outer Write/Preview `Tabs` markup, imports, `renderMarkdown`
  preview state and preview-only branches are removed from all four surfaces. Each form mounts
  exactly one `MarkdownEditorLazy` (one Tiptap instance) when it opens. Visual/Source switching,
  source-byte preservation, the unsupported-content notice and confirmation, the counter, the
  single form-owned over-limit message, `aria-invalid`/`aria-describedby` and the unchanged save
  payloads remain. Unrelated `components/ui/tabs` primitives were not deleted.
- Authoring arrangements (approved spec table): board/module main = name + description, rail =
  access/format, audiences, participation/schedule and Advanced; task main = title, content,
  template/parameters, rail = format/type, points, category, answers or submission policy,
  visibility and lifetime. The former shared INSTANCE block is presented as two sibling regions
  (template/parameters in main, lifetime in the rail) without changing state or payload semantics.
- Geometry: board/module dialogs cap at 1200px, task at 1360px, with 24px viewport clearance.
  One dialog-body vertical scroller; header and footer stay outside it. A named inline-size
  container (`authoring`, 1040px body threshold) switches `minmax(0, 1fr) 320px` with a 24px gap.
  The site form uses a `home-authoring` container at the shared 1100px usable-width threshold.
  At phone width the dialog is exactly `100dvw`/`100dvh` with 16px padding (343px body at 375px).
- Evidence actually run (2026-11-26):
  - baseline before changes: `cd frontend && bun run test:unit -- --maxWorkers=1` — 42 files / 391
    tests passed;
  - RED after the test updates: 4 files failed, 7 tests failed / 16 passed (outer tabs found where
    zero were expected);
  - GREEN targeted: 4 files / 23 tests passed; full unit: 42 files / **391 tests** passed;
  - `bun run typecheck` clean; `bun run build` clean (`MarkdownEditor` 503.77 kB / 159.05 kB gzip,
    reader `markdown` 154.50 kB / 51.39 kB gzip; public readers still do not load the editor chunk);
  - owned native PostgreSQL 18 + real Go backend (default feature profile) + real Vite stack:
    `desktop-workspaces.spec.ts` 5 passed / 5 expected project skips; combined
    `markdown-render.spec.ts` + `rich-text-editor.spec.ts` + `desktop-workspaces.spec.ts`
    **53 passed, 5 expected skips** in 1.8 min (46 renderer tests, 2 authoring projects, 5
    desktop/phone geometry tests).
- Measured geometry (real DOM, committed browser assertions with ±1px tolerance): board/module at
  1440px → dialog 1200, body 1152, layout 1148, main 804, rail 320, gap 24, equal column tops;
  task at 1920px → dialog 1360, body 1312, layout 1308, main 964, rail 320; task at 1100px →
  dialog 1052, layout 1000, stacked; phone 375px → dialog 375, body/layout 343, stacked, 44px
  input/button controls; site form 1104px at 1440/1920 with a 320px rail, 764px and stacked at
  1024, 343px and stacked at 375.
- Screenshots (inspected and accepted by main): `/tmp/opencode/desktop-workspaces/task1/` —
  `board-dialog-1440.png`, `module-dialog-1440.png`, `task-dialog-1920.png`,
  `task-dialog-1440.png`, `task-dialog-manual-1920.png`, `task-dialog-instance-1920.png`,
  `site-introduction-1440.png`, `site-introduction-1920.png`, `board-dialog-375.png`,
  `module-dialog-375.png`, `task-dialog-375.png`, `site-introduction-375.png`.
- Task 1 limitations, stated honestly: the global `PageContainer` cap was still 1152px (1104px
  usable) in Task 1, so the homepage stayed 1104px wide at 1920; Task 2 now raises it to 1600px
  outer / 1552px usable and the site form measures 1552 at 1920 and 1180 at 1440. The pre-existing
  7px document overflow at 375px from the legacy invite button was not hidden with
  `overflow-x: hidden`; Task 2 fixes the button wrapping and the document is 375px wide. The
  INSTANCE browser check is a layout check: with `deployment.enabled=false` the runtime instance
  binding endpoint is unregistered while the template catalog stays available, so this is not
  provider execution (Task 3 corrected the earlier "catalog disabled" wording); the root
  default-profile 5-test suite was not rerun in Task 1; independent review and main screenshot
  inspection are still required before publication.

**Task 2 — shared workspace and reader/organizer views (2026-11-26):** implemented and
independently reviewed. Base `9c4466b`; source and tests in `006809d`. Frontend-only; no backend,
API, migration, dependency or provider change and no new fetch/mutation call.

- Scope: `PageContainer`, `AppShell`, `style.css`, `BoardsPage`, `BoardPage`, `ModulePage`,
  `TaskPage`, `AdminBoardPage`, `AdminHubPage`, `AdminTemplatesPage`, `AdminInstancesPage`,
  `ProfilePage` (bounded simple form), the five relevant page unit tests and
  `frontend/e2e/desktop-workspaces.spec.ts`. `AdminModuleSection` was left unchanged because its
  header already wraps and its table already keeps local overflow.
- Geometry: the shared page cap is 1600px outer (1552px usable at 1920, 1180 at 1440, 764 at 1024
  with the persistent 212px sidebar). A named `workspace` inline-size container switches
  `minmax(0, 1fr) 320px` at 1100px usable, or `360px` for the task reader, with a 24px gap. Card
  collections count their own width: board modules two columns at 760px; module tasks and the
  admin hub/templates two at 720px and three at 1200px. Normal row order, no masonry. Reader prose
  text blocks keep an 80ch measure while code and tables use the panel and scroll locally.
- Admin board: header and all alerts stay full width; the DOM is module work first, then the
  320px rail with Join code, the existing status/visibility information and a labelled Lifecycle
  disclosure that starts collapsed. Publish/Unpublish/Archive/Delete keep their existing
  permissions and confirmation dialogs; action errors stay outside the collapsed region. The
  duplicate section-level Create module button is removed. The canonical Join code panel remains
  the automatic primary surface; the legacy invite toggle is explicit, wraps at 375px and still
  performs no automatic legacy GET.
- Task reader: description and attachments in main, participant submission/instance controls in
  the 360px rail at 1100px usable, full-width history below the workspace, no sticky or
  independently scrolling rail. Preview keeps the existing no-participant-controls/no-own-history
  predicates; no request is added by resizing.
- Evidence actually run (2026-11-26):
  - RED: targeted unit 5 files failed, 10 tests failed / 22 passed; real Chromium at 1920 measured
    the old 1104px page width (expected 1552), missing workspace regions, and a 366.4px legacy
    button at 375 (expected ≤343).
  - GREEN: `bun run test:unit -- --maxWorkers=1` — 42 files / **402 tests** passed (391 + 11 new);
    `bun run typecheck` clean; `bun run build` clean (same editor/reader chunks as Task 1).
  - Owned native PostgreSQL 18 + real Go backend (default feature profile) + real Vite + Chromium:
    `desktop-workspaces.spec.ts` chromium 10 passed / 2 phone-only skips; phone 2 passed / 10
    desktop-only skips; combined `markdown-render.spec.ts` + `rich-text-editor.spec.ts` +
    `desktop-workspaces.spec.ts` **60 passed, 12 expected project skips** (3.4 min final run;
    2.0 min on the preceding clean run). One earlier
    combined run flaked in the pre-existing rich-text `Code language` step and passed alone and on
    rerun; not hidden or skip-gated. *(Resolved 2026-11-27: the root cause was the editor toolbar not
    cancelling the default `mousedown`, so the contenteditable lost focus and the selection between
    `mousedown` and `click`; the command then ran against a lost selection. Fixed in
    `MarkdownEditorToolbar.vue` with a failing unit test first; see
    `docs/student-task-progress-verification.md`, "Resolved red gates".)*
- Measured geometry (real DOM, ±1px assertions): task participant 1920 → 1168 main + 360 rail,
  1440 → 796 + 360, 1024 → 764 stacked; board participant 1920 → 1208 main + 320 rail with four
  modules in 2 columns × 2 rows; module tasks 1920 → three columns × two rows, 1440 → two × three;
  admin board 1920 → 1208 main + 320 rail, 1440 → 836 main with the ordinary table fitting, 1024
  → 764 stacked with a long token scrolling only inside its table; admin hub eight cards 3×3 at
  1920 and 2×4 at 1440; admin users table >1200 with a ≤384 search input; profile remains 1104
  bounded; site form 1552/1180/764/343 and stacked below 1100; 375px admin board document width
  375 with a wrapping, ≥44px legacy button.
- Screenshots (inspected and accepted by main): `/tmp/opencode/desktop-workspaces/task2/screenshots/`
  — task participant 1920/1440/1024, task preview 1920, board participant 1920/1440, module
  participant 1920/1440, admin board 1920 (closed and open lifecycle)/1440/1024/375, admin users
  1920, site introduction 1920/1440/375, plus the Task 1 dialogs re-captured in the same run.
- Task 2 limitations, corrected by Task 3: **the "default profile disables the deployment-template
  catalog" premise was wrong.** The catalog is always served
  (`cmd/backend/routes_integration.go:137`; the boot guard `deployment_catalog_pg_test.go` and the
  root default-profile spec already create a template with every optional feature off). Task 2
  did not seed or measure the catalog: it inferred the grid from the shared `admin-cards` rule on
  the admin hub plus a unit structure test. Task 3 adds three and then three more real templates of
  its own through the authoring API on the same default profile and measures the grid against the
  real catalog total, which a fresh owned run showed as 4 then 7 records (the root default-profile
  suite creates one template first); the root suite, the CI inclusion of the new spec and the full
  matrix are done there. Independent review and main screenshot inspection are complete. Full
  details: `.superpowers/sdd/2026-11-26-desktop-workspaces/task-2-report.md` and
  `task-3-report.md`.
## CI optimisation pass (2026-11-26)

Status: **implemented, measured and published.** Evidence: `docs/ci-optimization-verification.md`.

Two green runs on the published source `5ac573f`: `45909528261` (push, cold) and `45946460043` (manual,
warm). Result: all three quality jobs start together, the integration image build drops from 93 s cold to
**8 s warm** (82 cached steps) confirming the cache-credential fix, and the 18 previously skipped browser
specs now execute. Net wall clock is **~7 minutes slower** (990 s → 1413 s warm) because that coverage
costs ~350 s plus ~105 s of extra UI browser time; it is a coverage gain, not a speed claim.

Measured baseline before touching anything: run
https://github.com/nrf24l01/aCTFb/actions/runs/45889089999 at `0da549e`, success, **990 s (16 m 30 s)** —
Frontend 36 s, Backend 188 s, Integration 738 s, Publish 54 s.

Changed in this pass (the "serial `integration`" wording in the 2026-11-14 packaging slice above is superseded
here; that historical entry is left intact):

- `integration` no longer declares `needs: [backend, frontend]`. It consumed no artifact from those jobs — it
  checks out, installs its own toolchains and builds the ten images itself — so the dependency only
  serialised it. `publish` still needs all three, so the tests-before-push invariant is unchanged.
- The integration image build uses `docker/bake-action@v7` with `push: false`, `load: true` and ten
  `actfb-<target>:ci` tag overrides instead of a hand-written `docker buildx build` loop. The action receives
  the Actions cache credentials a `run:` step does not, which is why the ten `type=gha` scopes in
  `docker-bake.hcl` were previously never read or written from this job. BuildKit parallelism is bounded at 2.
- The 18 browser specs that `run-e2e.sh` collected and skipped (`full-stage.spec.ts` 7 +
  `organizer-ux.spec.ts` 11) now run as a real gate through `./e2e/run-full-e2e.sh`, and `run-e2e.sh` is
  scoped to the one spec it actually executed. The other 5 of the former 23 skips were already covered by
  the default-profile step; `p1-core` is not duplicated.
- `scripts/test-production-packaging.sh` validates the job graph, the build shape and the publish gate
  semantically (`scripts/lib/ci-contract.sh`) instead of grepping workflow prose, with a self-test that
  mutates a temporary copy and proves each assertion rejects an unsafe edit.

Theory, **not** measured: ≈ −193 s from the dependency removal and ≈ −40 to −50 s from the cache fix, i.e.
roughly 13 minutes once warm. The first run after landing is still cold. The full-stack gate has never
executed in CI and is expected to **add** time; it is a coverage fix, not a speed win.

Local validation at this commit: `bash -n` clean on all four changed scripts; contract 66 passed / 0 failed
plus 11 self-test fixtures, and 19 failures against the pre-change workflow (gate proven live);
`./scripts/test-production-packaging.sh` 337 passed / 0 failed with one intentional SKIP for the image checks
(no fresh local images); workflow parses under PyYAML; `docker buildx bake --print` resolves all ten
`actfb-<target>:ci` tags with `linux/amd64` and per-target gha scopes; Playwright collects 18 / 1 / 24 for the
scoped full gate, the scoped `run-e2e.sh` and the unchanged operator default. `actionlint` was **not** run —
not installed on this host. The full-stack runner was **not** executed locally: its cleanup force-removes every
container created during the run, which is correct on an ephemeral CI host and unsafe beside the live operator
stack. (Superseded 2026-11-27: `e2e/lib/run-cleanup.sh` now removes only exact owned names on any host and
refuses broad removal outside a hosted ephemeral runner; see the quieter-student-ui entry below.)

Published state is unchanged: GHCR `latest` still resolves to the baseline `0da549e` images. Nothing from
this pass, and nothing from the desktop UI work, is published until this reaches `main` and a new run passes.

## Quieter student UI (2026-11-27)

Status: **published and verified.** Source `bc266beafdb78aeaea22c2d16de3b0037c3b4615`, CI run
https://github.com/nrf24l01/aCTFb/actions/runs/45974501044 — success 4/4 (Backend quality, Frontend quality,
Integration, Publish images), ~18 min. All ten images verified anonymously on GHCR (`latest` digest equals
`sha-bc266be…`, `linux/amd64`, revision = source commit): `docs/ghcr-verification.md`.
Spec `docs/superpowers/specs/2026-11-27-quieter-student-ui-design.md`, plan
`docs/superpowers/plans/2026-11-27-quieter-student-ui.md`, evidence `docs/quieter-student-ui-verification.md`.
Base `08a6df4`.

Implemented: unframed task description (`section[aria-label="Task description"]`), flag/manual submission
surfaces and history; one compact accepted/solved/review outcome using the response's `scoreAwarded`; concise
wrong-flag/network copy; duplicate solved badge and duplicate form status pills removed; card outlines replaced
by spacing plus existing hover/focus cues; student standing/participate/pentest frames removed; instance
developer copy and the fabricated-log placeholder removed. No API, authorization, persistence, TTL,
dependency or configuration change.

Verified locally: RED 14/28 before implementation; 416 frontend unit tests, typecheck and build pass; 12
real-browser checks and 12 geometry samples (375/1024/1440/1920) pass; `desktop-workspaces` 16 desktop + 5
phone tests pass; `rich-text-editor` 1 test passes.

Review fix wave: the compact success lines moved from the brand accent `--pine` (4.03:1 on black) to the
semantic success ink `--status-success-ink` `#9ccf8f` (11.74:1), asserted by unit tests and measured from
rendered pixels; the card `transition-colors` was removed; the history `Rejected` assertion is restored; and
the full-stack 18-spec Docker gate now **passes locally** (`18 passed (4.2m)`, 0 new containers/volumes).
419 unit tests, typecheck, build, both `desktop-workspaces` projects, `rich-text-editor`, the real-browser
script and the pixel proof all pass.

Published CI counts from the run logs: Backend quality 50 packages `ok` (13 without test files, 0 failures,
also under the race detector), Frontend quality 45 files / 419 tests plus typecheck and build, Integration
`p1-core` 1 passed, default-profile 5 + 69 passed with 21 project-exclusive skips, full-stack 18 passed, all
real-PostgreSQL/Redis/migration groups `ok`, packaging 424 checks, CI-contract 14 and cleanup-guard 21 checks,
production image and auth/proxy smokes `PASS`, Publish images success. Published frontend assets contain
`Incorrect flag. Try again.`, `text-status-success-ink` and `Awaiting review`, and no `Already solved` /
`points awarded` strings. No migration, `config.yaml`, `.env` or `/api/v2` change, so operators only run
`docker compose pull && docker compose up -d` in `deploy/`.

## UI emoji audit and back-link icons (2026-11-27)

Status: **published and verified.** Source `f10fbf5`, published from `main` at
`3ac89c04fa0f9c41a4263093f099fb9a0a9fa987` (the source commit plus the review-artifact commit), CI run
https://github.com/nrf24l01/aCTFb/actions/runs/45982934703 — success 4/4, 10:32:18Z → 10:57:49Z. CI
counts from the run logs: Frontend quality 45 files / 421 tests plus typecheck and build; Backend
quality 50 packages `ok`, 13 without test files, 0 failures; Integration `p1-core` 1 passed,
default-profile 5 + 69 passed, full-stack 18 passed, packaging 424 / CI-contract 14 / cleanup-guard 21
checks. All ten GHCR images verified anonymously — `latest` digest equals `sha-3ac89c0…`, `linux/amd64`,
`org.opencontainers.image.revision` = the full source SHA: `docs/ghcr-verification.md`.

No app-owned emoji exist in rendered UI; the only decorative text affordance was the `‹` back-link
prefix on seven pages, now a Lucide `ChevronLeftIcon` (`aria-hidden`, `fill="none"
stroke="currentColor"`, 14 px). Details and evidence: `docs/ui-icons-verification.md`. User-authored
Markdown, test fixtures and docs prose keep their emoji. No API, RBAC, migration, sanitizer, dependency
or config change, so operators only run `docker compose pull && docker compose up -d` in `deploy/`.

## Student task progress (2026-11-27, backend/contract, implemented and published)

Status: **Task 1 backend and contract implemented, tested, independently reviewed (spec + quality
APPROVED) and published.** Source base `6aa65d5`; spec
`docs/superpowers/specs/2026-11-27-student-task-progress-design.md`, plan
`docs/superpowers/plans/2026-11-27-student-task-progress.md`. Published from `main` at `91d76b6`.

Implemented: additive `TaskProgress` (`solvedTasks`, `totalTasks`) on `BoardMe`, `ModuleListItem` and `Module`;
participant `completion=SOLVED|UNSOLVED` task filter applied before count/pagination; one batched
`TaskProgressByModule` aggregate over service-qualified module IDs; board summary over all permitted active
`TASKS`/`EXTENSION` modules (no 100-row cap); acceptance counts distinct visible tasks for the current
`USER`/`TEAM` subject (zero-point accepted included, pending/rejected excluded); progress omitted for preview,
revoked, unjoined and team-less subjects and explicit `0/0` for an eligible empty board; `SOLVED` in a staff
preview returns an empty page without exposing own solved flags. Existing envelopes, routes, RBAC, scores and
default list behaviour are unchanged; no migration, index, dependency or operator configuration change.

Evidence: real-PostgreSQL aggregate/security/filter tests (individual, team, team change, zeropoint acceptance,
multiple attempts, manual pending→accepted, audience/access-group revocation, joined staff scope, unjoined and
preview omission, empty modules, >100 tasks and >100 modules, cross-board IDs, invalid filters) plus real-HTTP
schema/omission/filter proof. Task 2 delivered the student UI, Task 3 the real-browser evidence; the whole-branch final review is
`docs/student-task-progress-review.md`. Publication is closed: run `46132838936` (push, `91d76b6`) passed
4/4 jobs and all ten GHCR images were verified anonymously (`docs/student-task-progress-verification.md`,
`docs/ghcr-verification.md`).

## Student task progress UI (2026-11-27, frontend, implemented and published)

Status: **Task 2 frontend implemented, tested, independently reviewed (spec + quality APPROVED) and
published.** Source base for the UI slice `8154f1b`; published from `main` at `91d76b6`; spec and
plan as above.

Implemented: solved task cards use the existing semantic success ink at 8% over black (12% on hover) with
no new border, badge or motion; participant module cards show a 4 px unanimated server-backed fraction and
a check-circle only for fully solved nonempty modules; module task pages keep the unfiltered module total,
add server-side `All / Unsolved / Solved` filtering with `aria-pressed` and 44 px targets, and load tasks
beyond the first 100; the board module area shows one compact `Task progress` summary read from
`BoardMe.taskProgress` (not summed cards or score); module lists also load beyond 100 using the server
total. Filters/progress stay hidden for preview, unjoined, unavailable, `PENTEST` and `ATTACK_DEFENSE`
surfaces. `TASKS` and `EXTENSION` task lists share the existing task endpoint. Route changes, rapid filter
changes, load-more double clicks and out-of-order responses are guarded; filtered empty states use the
ruled `No solved tasks` / `No unsolved tasks` copy and keep the controls visible.

Evidence: frontend unit suites (RED before components, then 448 tests in 49 files with one worker),
`bunx vue-tsc -b` and `bun run build` pass. No API, RBAC, score, migration, dependency or operator
configuration change. Browser journeys, screenshots and computed contrast are recorded in the Task 3
section below; both slices passed independent review, and the whole-branch final review is
`docs/student-task-progress-review.md`.

## Student task progress verification (2026-11-28, final review approved, published)

Status: **published from `main` at `91d76b6`; whole-branch final review APPROVED
(Spec + Quality, no Critical/Important findings); one push-triggered CI run passed 4/4 jobs and all ten
GHCR images verified anonymously.** Task 1
(`6aa65d5..8154f1b`) and Task 2 (`8154f1b..12872e1`) both passed independent spec and quality review.
Task 3 added carried-over regression tests, this record, and two bounded fixes for the red gates the
first evidence pass found: the editor toolbar now cancels the default `mousedown` so the editable
keeps focus and selection (a real authoring bug behind the long-standing `rich-text-editor`
`Code language` flake), and the full-stack leak assertion now waits for the exact container IDs that
appeared during the run to finish deleting before it fails. The final review artifact is
`docs/student-task-progress-review.md`; its six Minor items were closed as documentation/cleanup only,
with product code frozen at the reviewed commit.

Publication is closed with actual evidence: run
https://github.com/nrf24l01/aCTFb/actions/runs/46132838936 (push, `91d76b6`) — Backend quality, Frontend
quality, Integration and Publish images all succeeded; the ten GHCR images were verified anonymously
with matching `latest`/`sha-*` digests, `linux/amd64` configs and the full `91d76b6…` revision label
(`docs/ghcr-verification.md`).

Evidence (`docs/student-task-progress-verification.md`): 8/8 focused real-PG/HTTP/contract tests with
no skips and fresh migrations to v20; full Go build/vet and 1069 passed / 24 dependency-group skips;
49 frontend files / 452 tests on one worker plus typecheck and build; real-browser individual, manual,
filter, paging (>100 tasks/modules), team-change, all-solved, empty, preview and unjoined journeys with
15 screenshots and computed contrast/focus/44 px/overflow measurements; default-profile browser gate
exit 0 (5 default-profile tests plus 69 passed / 21 project-specific skips); full-stack Docker
acceptance exit 0 twice (19 passed = 18 full-stack + 1 `p1-core`, 5 default-profile skips, 0 new
containers/volumes). The `e2e/test-run-cleanup.sh` guard suite is 30/30. Cleanup, limitations and
exact counts are in that document. The CI run re-confirmed the same gates on the exact published
commit (49 files / 452 frontend tests, 63 Go packages with 0 `FAIL`, 1 `p1-core` + 5 default-profile +
69 passed / 21 skipped + 18 full-stack browser tests, 424 packaging checks, 14 CI-contract guards,
30 cleanup guards).

## 2026-12-07 — Module-first redesign P0 / reference P1 (visual review pending)

Authoritative execution ledger, route/component map, contract-gap table and current evidence:
[`redesign/P0_EXECUTION.md`](redesign/P0_EXECUTION.md). Base `48189aab1abb99322cae7fc5e49ad842c918101d`;
owner inputs `artifacts/`, `docs/redesign/`, `task.tar` were initially untracked and preserved.

- **implemented / verified baseline:** Go test/vet, 49 frontend files / 452 tests, typecheck+build.
- **implemented / verified local boot:** disposable PostgreSQL 18, all existing migrations applied by
  the real backend, `/ready` and operator admin bootstrap; no production mutation.
- **implemented / verified reference:** Industrial + Graphite token foundation, self-hosted Sans/Mono,
  participant shell/module selection and mobile contextual scoreboard, real category grouping/search,
  persistent URL-driven FLAG workspace. Existing non-FLAG reader composition retained.
- **implemented / verified tests:** 55 frontend files / **511 tests**, typecheck+build; real Chromium
  journey **13.6s / 14.6s total** with wrong/correct flag, canonical score/progress/history,
  Back/Forward/reload, delayed-request selected-tile anchoring and close scroll/focus restoration,
  pending review, real 404, safe browser state; **18 screenshots** at 1440/1024/390/320 plus Graphite.
- **implemented / reviewed:** two disjoint implementation workers and independent lifecycle reviewer
  explicitly selected `bobr-cli-proxy/deepseek-v4.1-flash` (BobrSeek v4.1 Flash); review APPROVED after
  FLAG-only gating and experimentally verified reflow correction. No claim that `ali` was selected.
- **partial / pending owner:** P1 visual acceptance, split-versus-modal usability choice, broader
  legacy browser geometry/palette gate migration, full accessibility/performance/two-hour trial.
  Evidence and exact source hashes: `artifacts/redesign-p1/`; review guide:
  [`redesign/P1_REFERENCE_REVIEW.md`](redesign/P1_REFERENCE_REVIEW.md).
- **blocked / out of slice:** scoreboard matrix/history need an approved additive contract; P2–P5
  migration is gated on P1 reference-screen review. No design acceptance inferred from test results.

### P1 follow-up — task selection blink (2026-12-07)

- **implemented / verified:** fixed the user-reported whole-workspace blink. Real Chromium with a held
  task GET proved the grid went `block/777.6px → none/0px → block/777.6px` on every task switch.
  Task type reset plus the reader's initial `loaded(null)` caused the parent to collapse the split.
- The current-scope authorized task list now supplies **loading geometry only** for known FLAG items.
  The new reader still clears previous content/answers immediately, and actual task reads retain all
  composer/history/participation authority. Unknown direct URLs and other formats remain full readers;
  errors/denials discard the geometry hint. No API/domain/client/security-boundary change.
- Changed: `ModuleWorkspace.vue`/test, `ModulePage.vue` (scoped metadata accessor),
  `TaskPage.vue`/test, `frontend/e2e/redesign-workspace.spec.ts`.
- Fresh checks: **55 files / 512 tests PASS**, typecheck/build PASS (existing editor size warning only);
  real browser **13.5s / 14.9s total PASS**, including held-request open/switch grid geometry assertions,
  flag verdicts, answer reset, scroll/focus, Back/Forward, pending review and error paths.
- New evidence: `artifacts/redesign-blink-fix/`; initial P1 evidence is retained separately.
  Local preview remains running at port 15187 for owner inspection. This is a functional fix,
  not owner visual approval.
- **independent review: APPROVED**, BobrSeek v4.1 Flash session
  `ses_daec58ebcffeRlT7H5lTXk7VoW`, against the three production hashes recorded in the blink-fix
  manifest. Reviewer confirmed loading hints grant no content/participation access, scope resets,
  denial overrides, answer clearing and held-request regression coverage; no blocking findings.

### P1 follow-up — unused wide-screen task columns (2026-12-07)

- **implemented / verified:** owner screenshot showed populated task rows using only part of the content
  area. Real measurements: at 1920/2560 CSS px, the 1552px grid reserved eight 187px columns for five
  tasks; populated width was only 967px. At 1440px the unused region was 400px.
- Scoped fix: `ModulePage.vue` category grid uses `auto-fit` instead of `auto-fill`, collapsing empty
  tracks so actual tiles share the available content width. The existing 1600px page cap is retained;
  no global shell, narrow/split breakpoint, domain or API changes.
- Added real-browser occupied-row coverage assertions and captures at **1920 and 2560** in addition to
  1440/1024/390/320. The assertion failed before the fix (400px unused) and passes after.
- Fresh verification: **512 tests / 55 files PASS**, typecheck/build PASS (existing editor size warning);
  real browser **14.3s test / 15.3s total PASS**, **20 captures** in
  `artifacts/redesign-responsive-fix/`. Wide grid, mobile and selected-task screenshots inspected.
  Preview at port 15187 uses the correction now. Owner visual acceptance remains pending.

### P1 follow-up — more columns on larger screens (2026-12-07)

- **implemented / verified:** owner requested density rather than stretched cards. The module grid alone
  now uses fluid available width; other pages retain their default 1600px/bounded caps. `PageContainer`
  gains an opt-in `fluid` prop; only `ModulePage` opts in.
- Container-driven tile sizing yields **6 columns at 1440, 8 at 1920, 10 at 2560 CSS px** when enough
  actual tasks exist. The 224px minimum applies from 720px usable grid width; smaller grid containers
  retain the 168px minimum (including mobile), so the 1440px task split has three readable columns.
  Empty tracks still collapse; no phantom tasks or fabricated data.
- The disposable owner preview was expanded through the real admin API from 40 to **80 FLAG tasks**
  (10 per existing category), preserving existing solves. Production was not touched. The automated
  isolated fixture now uses **60 real FLAG tasks across six categories** to exercise column growth.
- Changed: `PageContainer.vue` + new tests, `ModulePage.vue` scoped sizing, existing real browser spec.
  Fresh checks: **56 files / 515 tests PASS**, typecheck/build PASS (existing editor size warning only);
  real browser **16.7s / 17.8s total PASS**, including exact content widths and 6/8/10 column assertions,
  mobile/no-overflow, task loading/FLAG/scroll/history regressions. Live owner preview independently
  measured 80 tiles and the same 6/8/10 columns.
- Latest screenshots/source hashes/logs: `artifacts/redesign-density/` (**20 captures**, including
  1920/2560). Wide and split screenshots inspected; visual acceptance remains owner-controlled.

## 2026-12-07/08 — Redesign P2–P4 participant, operator and authoring slices (uncommitted)

Authoritative ledger: [`redesign/P2_P5_EXECUTION.md`](redesign/P2_P5_EXECUTION.md). Base still
`48189aab`, working tree only; nothing committed, pushed or deployed; production untouched.

- **implemented / verified participant:**
  - `BoardsPage` is a compact searchable/paged catalog with code-only join; `BoardPage` is dominated
    by the real module selector with one lifecycle/meta line, inline standing, `#team` anchor and a
    contextual "Board actions" leave flow. Real join/leave, scoped permissions, private/denied branch,
    TEAM panel and >100-module pagination preserved; new colocated helpers keep the components small.
  - `ScoreboardPage`/`ScoreboardTable` render the canonical server ranking only: canonical `place`
    ties, right-aligned score, local participant search that never re-ranks, own USER/TEAM row
    highlighted by `subject.type + uuid`, separate own-place line when filtered out, explicit
    not-joined / hidden-rating / unranked / refresh-failure states, route+account generation guards.
    Matrix, module ranking, history, first blood and trends stay **blocked** (no contract).
  - Auth/public/profile: grouped Profile (Account/Security/Email/Appearance), accessible local-only
    theme picker over the validated registry, neutral anti-enumeration mail copy from real responses,
    safe post-sign-in redirects, honest denied-vs-missing pages, concise landing page.
  - MANUAL tasks now write in the main column instead of a narrow rail; native PENTEST/AD pages got
    semantic status/heading cleanup and a route-keyed remount so their polling cannot leak across
    modules (FLAG workspace stays persistent).
- **implemented / verified organizer:**
  - Scoped Studio: module master-detail, live permission gates, `?section=content|reviews|access|settings`
    + `?module=`, code join in Access, lifecycle in its own section; dedicated full-page task editor
    (`/admin/boards/:b/modules/:m/tasks/new|:t/edit`) over the same shared form/payload builders, with
    dirty route/param guard, focus-to-first-problem, write-only answers and no autosave.
  - Dedicated board/module editor pages (`/admin/boards/new`, `/:b/settings`, `/:b/modules/new`,
    `/:m/edit`) share the extracted form composables with the legacy dialogs, which stay compatible.
    Create is global-admin only; edit requires live `board.update`/`module.update` (board- or
    module-scoped); permission read failure shows no form.
  - Reviews: queue → real submission text/files → confirmed verdict, no control before evidence, 409
    re-reads server truth, award only from the response, no fake FLAG manual review.
  - Operator pages: compact users/groups/integrations/instances/plugins/templates/site composition with
    real CRUD preserved, `FEATURE_DISABLED` vs 403 vs 404 vs network distinguished, kind ≠ driver,
    immutable versions, preview/plan never applied, write-only credentials, explicit plugin grants.
  - Shell: capability-driven navigation (platform vs studio vs participant), no permission leak from a
    foreign board's response, `admin` root redirects to real Boards instead of a card hub.
- **fixed from independent review:** integration edit no longer sends blank `settings`/publication
  policy (which the backend replaces, erasing stored provider options); staff page admits module-scoped
  reviewers and mounts only authorized work areas; task/board/module editors guard same-record param
  changes (Vue Router does not fire a leave guard there).
- **verified checks (final):** frontend **87 files / 772 tests PASS**, `vue-tsc -b` PASS, production
  build PASS (only the pre-existing large MarkdownEditor chunk warning); Go `go build ./...` /
  `go vet ./...` / `go test ./...` PASS (50 packages, no failures) plus the PostgreSQL integration tests
  run explicitly against the disposable database.
  Real Chromium: legacy Markdown gate **46/46** (link assertion now checks the active `--link` token and
  ≥4.5:1 contrast on both themes), P1 workspace journey PASS (**9.3s**), new
  `e2e/redesign-journeys.spec.ts` PASS (**7.4s**) covering catalog → profile/theme → canonical
  scoreboard → manual review accepted by a real admin → Studio task authoring/dirty guard/validation,
  over real HTTP with 25 journey screenshots plus the 20 re-captured workspace screenshots.
- **fixed a real cross-cutting visual defect:** shadcn-vue `Tabs` used `data-horizontal:`/
  `data-vertical:` variants that Tailwind v4 does not define, so tab lists rendered as a stretched row
  and could cover the authoring footer at 320px. Added the two `@custom-variant` shims to `style.css`
  (verified in Chromium: column layout, wrapped list, clickable footer).
- **real-backend authoring/operator gate** (`e2e/redesign-authoring.spec.ts`, PASS 2/2): board and
  module editors create + update real records and guard a dirty navigation; every operator page is
  probed against the live API so the assertion follows the real deployment (200 ⇒ real data rendered,
  404/500 ⇒ the page reports it and never fabricates an empty collection) at 1440/390.
- **Docker runner verified for real** in the disposable preview (NATS JetStream + `cmd/instance-worker`
  + `deployment/integrations` enabled): the runner reports 5 drivers and answers the real test subject
  with `connection succeeded`; `POST /admin/integrations/{id}/test` now returns `200 {"ok":true}` and
  flips the integration to `CONNECTED`. Fixed the backend gate that made a credential-less socket-local
  Docker/Podman integration untestable (`credentiallessProvider`, regression test on real PostgreSQL).
  Proven live that a UI rename preserves `settings` and `instancePublicationPolicy` (DB inspected).
  Template create → validate → preview also passed for a docker-backed OCI manifest.
- **open backend contract defect:** unfiltered `GET /admin/instances` returns 500 (`ErrInvalidScope`
  from the board-scoped permission with an empty scope) while `?boardUuid=` returns 200, although
  Swagger documents it as an admin inventory with optional filters. Needs an additive global permission
  or a global-admin marker; not patched unilaterally.
- **evidence:** `artifacts/redesign-p2-p4/` (`workspace/`, `journeys/` incl. `journey-captures.json`,
  `source-sha256.txt`, `summary.txt`).
- **partial / open:** owner visual acceptance of every new screen; `desktop-workspaces.spec.ts` legacy
  geometry assertions still describe the removed 212px participant rail / card template catalog and need
  migration; full WCAG/perf/two-hour-session trials; scoreboard matrix/history remain contract-blocked.

### 2026-12-08 — fresh multi-screen screenshot pack

- **implemented / verified capture-only:** two explicit BobrSeek screenshot subagents split phones
  and desktops; a third read-only checker identified task/404 readiness selector mistakes.
  No application source changes, provider workloads, submissions or review verdicts for this capture run.
- **242 original PNGs**, **14 contact sheets**, browsable `index.html`, coverage notes, route/role/theme/
  viewport manifests and source/image SHA-256 files. Dimensions are CSS pixels at DPR 1:
  phone 320×812 / 390×844, 13″ reference 1440×900, 16″ reference 1920×1200,
  32″ QHD 2560×1440 and 4K 3840×2160. Inch labels are references, not physical-device certification.
- Main inspected actual phone FLAG/editor/review and desktop module/editor/4K FLAG images.
  Fresh independent acceptance: every PNG decodes and matches its viewport dimensions; no capture
  failures, unhandled browser exceptions or measured document overflow; ZIP CRC and metadata secret scan pass.
  Known runtime inventory failure and unavailable plugin route are captured honestly, not counted as working.
- Pack: `artifacts/redesign-screen-pack-2026-12-08/index.html`;
  ZIP: `artifacts/actfb-redesign-screens-phones-13-16-32-2026-12-08.zip` (15.15 MiB).
  Visual approval and the delivery gaps above remain owner-controlled.


---

## Agent pack S0–S8 implementation status (2026-12-17)

Source of truth: `aCTFb-agent-pack.zip` (`START-HERE.md`, `README.md`, `spec/01…07`). Owner decisions 1–6
preserved; KubeVirt+CDI and mixed networking mandatory; all work additive on the reviewed snapshot `6490f14`.

**Implemented (verified this branch, branch `feat/agent-pack-s0-s8`):**
- S0 baseline: HEAD matched the reviewed snapshot; `go vet ./...` exit 0; `go test ./...` green before edits;
  pack `verify.py` passed; migration head was 021.
- S1 authoring projects: migration `022` (projects/grants/drafts/commits/releases/autosaves);
  `internal/project` — bare-repo store (fixed-argv git, sanitized env, CAS), TAR/TGZ/ZIP normalization
  (A01/A03 halves), legacy `task.tar` plan (A02; zero script execution proven against the real fixture),
  `actfb.dev/v1` package classification of all five pack examples, PG-backed service with CAS drafts,
  immutable releases, restore-as-new-commit, diff and TAR/ZIP export; `/api/v2/admin/projects` +
  `/admin/imports` HTTP with Swagger regeneration (pinned toolchain); Library page, import dialog with
  Learner/Staff/Build labels, workspace with lazy CodeMirror 6.
- S2 artifacts/builds: migration `023`; `internal/artifact` (content-addressed blobs, quota reservation,
  resumable upload sessions with idempotent parts, refresh reconciliation — proven against RustFS);
  `internal/builder` (input hash over the effective build context, DockerRunner with sanitized env and
  fixed argv, real gated build; job dedupe, claim/fencing, reclaim-after-crash on PG).
- S3 networks/placement: named networks unlock mixed VM+CONTAINER templates (validator diagnostics for
  CIDR/duplicates/dangling refs); migration `024` per-fabric, per-logical-network leases — repeated
  identical CIDRs across subjects and integrations no longer collide while legacy single-claim uniqueness
  is preserved (A10 core invariant); Docker multi-NIC with platform-owned static addressing, proven live
  on the real daemon (two subjects, dual-homing, isolation).
- S5 cluster: kubernetes driver batch/v1 finite Jobs (restartPolicy Never, bounded deadline, status
  captured before TTL deletion); KubeVirt multi-NIC VMs (Multus claims from operator pool, artifact-backed
  CDI dataVolumeTemplates); **live cluster evidence** (`scripts/acceptance/cluster-fabric.sh`, minikube
  1.35.1 + KubeVirt 1.10.0 + CDI 1.67.0): A11 pod+Job+ErrImagePull, A12 CDI import + VMI Running,
  A13 Pod↔VM connectivity + clone independence + per-object-kind teardown — ALL CLUSTER GATES PASSED.
- S6 pentest stages: migrations `025`/`027`; unordered stage ledger, unified one-field flag submission,
  per-instance SHA-256 verifiers (plaintext never stored), immutable solves unique per
  (module, subject, stage) — replays return the original solve, concurrent team submissions serialize to
  exactly one award, credit survives reset (A14 backend, PG-proven); `/pentest/flags` + `/pentest/progress`
  HTTP; stage panel UI honoring disclosure policies.
- S7 personal A+D: migrations `026`/`028`; one private repo per (module, user) (idempotent, opaque repo
  ids, no integration reference — the 011 trap resolved by a discriminated variant table); hashed-verifier
  tokens with immediate revocation; Git Smart HTTP outside the JSON API (real git clone/push/ls-remote
  verified, anonymous denied, mid-session revocation effective, hidden refs isolated); **push schedules
  zero builds and zero checks** (counter-asserted); manual runs pin the exact commit with idempotency
  replay and versioned reruns; regrade batches model PREVIEW→APPLIED→REVERSED; personal panel UI
  (Screen F) with token-shown-once UX.
- S8 ops: feature-flag disabled boot contract (projects default off; validation names the missing
  operator setting); populated-install upgrade test 021→head (A22) with legacy rows untouched; guarded
  destructive down; deploy bundle volumes + `attack_defense.git_repo_root`; quickstarts in
  `docs/agent-pack-quickstarts.md`.

**Verification commands (exit 0 unless noted):** `go vet ./...`; `go test ./...` (with
`ACTFB_TEST_POSTGRES_DSN` for PG suites: platform/postgres, instances, attackdefense, deployment,
project, artifact, builder); `bash scripts/acceptance/cluster-fabric.sh` (live cluster);
frontend `bun run typecheck`, `bun run test:unit` (118 files / 1179 tests), `bun run build`.

**Partial / honestly unverified:**
- A05 BuildKit isolation is contract-tested (fake runner + real docker build of a fixture) but not
  load-tested for concurrent worker convergence under production hardware.
- A07 end-to-end participant award ran at the service level; the browser journey was not captured in
  this pass.
- A09 disk conversion (QCOW2→RAW/VMDK/VHDX, OVA mapping) has the artifact model and CDI path but no
  licensed fixture run; ISO installer flow is unimplemented.
- A16 push-race under simultaneous Run tests is covered by conflict semantics tests, not by a real two
  client race.
- Proxmox multi-NIC/`DiskPreparer` and the Docker+Proxmox cross-kind live pair (A10 VM half) remain
  UNVERIFIED — no Proxmox instance was available; the fabric contract is proven on the cluster path.
- Screens A–C (Library/Workspace/Topology graph) implement the list-based operations; the Vue Flow
  graphical editor and bidirectional YAML round-trip are not implemented in this pass.
- Regrade execution (A17) has the batch model and dry-run/apply/reverse state machine but no end-to-end
  scoring adapter run.

**Remaining blockers:** none for local development; live provider evidence beyond the cluster pair
requires operator infrastructure (Proxmox host, licensed disk fixtures, production runner images).


### Agent pack review pass (2026-12-17, second round)

An independent review of the branch found two Critical and five Important defects; all are fixed
with regression tests, plus every actionable minor:

- **Critical — HEAD did not compile**: `internal/project/http/staging.go` was never committed.
  Fixed; proven by building a clean worktree export of HEAD.
- **Critical — Git Smart HTTP dead in production**: the adapter stripped `/git` so the backend's
  own `/git/r/` gate 404'd every request; tests had mounted the backend directly. Fixed and pinned
  with an adapter-level test at the exact wired composition.
- **Important — attempt numbering race** (no row lock despite the comment): concurrent dispatches
  with different keys could share an attempt_no. Fixed with `FOR UPDATE`; six-racer test proves
  contiguous numbering.
- **Important — RestoreCommit merged instead of replacing** and recorded a digest that did not
  match the committed tree. Fixed to exact replacement under the same project row lock; test pins
  removal of later files, digest equality and an empty diff against the source commit.
- **Important — named-network semantics were silently dropped at provisioning** (validation-only).
  Now wired end to end: the operator's `network.fabric` identity (validated slug, never manifest
  input) drives one fabric-scoped lease per manifest network per integration, `allocation()` fans
  all live claims into `Allocation.Networks`, the KubeVirt builder and the Kubernetes pod
  annotation consume them through a shared `runtime.MultusNADName` derivation, and a start on an
  integration without a fabric fails loudly (422 with guidance, zero leaked leases). PG tests
  cover the start flow and the refusal.
- **Important — per-instance Docker networks leaked on destroy** (address-pool exhaustion).
  Destroy now reclaims every instance-owned network; real-docker test with three networks.
- **Important — unbounded request bodies** in six new project handlers; all bounded.
- Minors: fake `FinishedAt` metadata, publish version race + unused `GrantPublish` gate, builder
  Dockerfile-path escape + wrong duration reporting, nested `.git` acceptance, unused parameter,
  artifact session ownership/lifecycle checks, per-run-unique artifact test payloads.

Also corrected honestly: **S3-T3 (placement profiles) was not implemented** — its plan checkbox is
back to open; the fabric identity is carried per-integration in the trusted network pool instead,
which is the seam the placement-profile picker will consume when implemented.


### Agent pack continuation slice (2026-12-17, "do it all")

The remaining independent scope after the first review pass, with the second review's findings fixed:

- **Keystone compile + materialization (A07/A18 path)**: `internal/pkgcompose` compiles
  actfb.dev/v1 environments into native actfb.dev/v1alpha1 manifests (context-digest-pinned image
  refs, declared-endpoint-only exposure, flag/stage validation, library/vm-disk refs reported as
  unresolved — never dropped). Migration 029 pins (release, kind) → immutable native versions;
  `MaterializeRelease`/`BindRelease` advance one reserved `mat-<uuid8>-<kind>` template's version
  instead of forking. Publishing a release can now reach board tasks through the existing instance
  flow. Fixed a real pkgyaml parser bug the pentest fixture exposed (consecutive flow-map items).
- **Personal A+D complete surface**: HTTP routes with starter provisioning into a real bare repo
  (compensating cleanup), one-time tokens, run dispatch with stale-commit conflicts, attempts —
  behind `resolvePersonalModule` (ATTACK_DEFENSE kind, no legacy external assignments, participant +
  audience gate) so no module id is reachable by an unauthorized caller.
- **uploads/artifacts + operations HTTP adapters**: resumable multipart with server-clamped kind
  quotas and pre-allocation size sums; operations ledger read/cancel scoped to owner or staff.
- **Compose (A06)**: bounded parser (unsupported keys listed, interpolation refused) + expansion into
  compiled components; the pack fixture compiles and passes the native validator.
- **Regrades (A17)**: dry-run deltas (+50/-40 proven), exactly-once apply, replay no-op, exact
  reversal from the audit trail, staff-gated, HTTP surface.
- **Disks (A09)**: content-identified inspection (QCOW2/VMDK/VHDX/ISO; RAW declared-only; sparse
  overcommit rejected) with bounded header reads, and CDI DataVolume rendering from verified
  digests. Conversion to RAW/VHDX targets and the ISO installer flow remain unimplemented.
- **Backup (A21)**: GC dry-run reachability against the real schema (archives release roots;
  live dependencies retained) and restore-manifest consistency verification.

Second review round (delta `97c5943..2a05bbb`) found Important A/B/C + five minors; all fixed:
the personal-route module gate (also found independently), the materialization slug identity
(package slugs are per-owner unique — reserved `mat-` namespace + slug forced into the model),
upload quota ceilings + pre-allocation caps, reconcile actor scoping, regrade reversal fail-loud,
pkgyaml indent cap, diskimage bounded reads, and the BindRelease dual gate (project publish +
`module.tasks.manage` via the new ModuleAuthorizer port).

Still open: Proxmox half of A10/A18 (BLOCKED on the host), disk format conversion + ISO installer
(A09), build-worker binary consuming the builder library, release-image rebuild verification
(A22 images), real-browser capture of the new journeys, WCAG certification.


### Agent pack final slice (2026-12-17, "do all except proxmox tests")

- **Build-worker binary**: `cmd/build-worker` polls the durable queue, resolves inputs from the
  payload store (migration 030 — the queue carries only the job id and input hash), claims with
  lease + fencing generation, advances QUEUED→PREPARING→BUILDING→VERIFYING, seals success with a
  registered artifact and failure with a bounded code, and reconciles expired leases back to QUEUED
  (generation preserved so the stale worker stays fenced). Requires object storage before
  registering outputs — missing storage seals FAILED, never fakes success. Worker tests prove the
  success and failure lifecycles against real Docker + PostgreSQL. Wired into the Makefile workers
  target.
- **Disk conversion (A09)**: `diskimage.Converter` transcodes between QCOW2 and RAW via the
  operator-pinned qemu-img with fixed argv, context-deadline bounds and staging-root path
  validation. The real conversion test skips honestly — qemu-img is not installed in this
  environment; path validation runs without the binary. With the existing content-identified
  inspection and CDI DataVolume rendering, the non-Proxmox disk pipeline is complete:
  upload → inspect → artifact → convert → import manifest.
- Excluded per owner instruction: Proxmox tests (A10/A18 VM half — still BLOCKED on the host).


### Agent pack review round 3 (2026-12-17, delta 2a05bbb..ee938fb + RustFS slice)

The independent reviewer verified every round-1/2 fix still holds, then found one new Critical and
two Important defects in the newest slice — all fixed with tests:

- **Critical — executor empty checkout**: the personal run executor archived from an
  unpopulated git-dir and never noticed (archive failures were invisible — no `cmd.Wait()`), so
  every production personal run would execute the checker against an empty directory. Fixed: the
  executor computes the git-dir from the configured root + repo id, `git archive` waits and fails
  on non-zero exit or zero entries, and `gitInitBare` no longer silently reuses a leftover
  partial-provisioning directory. Tests prove the pinned learner file reaches the checker with
  exact content and that archive failures are loud.
- **Important — build output registration**: a nil-registrar run sealed SUCCEEDED with a nil
  output reference, and the reference row looked like content bytes to GC/restore. Fixed: nil
  registrar seals FAILED/`ARTIFACT_REGISTER` (matching the worker's own doc), `Complete` is called
  only with a real artifact id, and provenance now explicitly marks registry-reference rows.
- **Important — worker poll starvation**: poll+claim let two workers fight over one job. Fixed
  with `ClaimNextQueued` (FOR UPDATE SKIP LOCKED); a concurrency test proves two workers claim
  different jobs.
- Minors: the AD worker now actually applies the personal executor options (they were dead code);
  build payloads are bounded (64 MiB) with a clear enqueue-time error; diskimage staging paths are
  normalized before the prefix check.

Also this round: `deploy/compose.yaml` gains the bundled RustFS service under the optional `s3`
profile (pinned digest, healthcheck, loopback-only API; `storage-init` waits on RustFS health with
`required: false` so external S3 still works). Both profile combinations validate; baseline
composition unchanged.

Pre-existing flake note (not a regression): two `internal/access` audience tests fail only under
the full parallel PostgreSQL sweep; that package is untouched by this branch (empty diff) and
passes standalone and at package level.

## 2026-12-17/18 — Playwright walkthrough follow-ups (open tasks)

Browser-verified on the dev stack (main @ 894d01f + working tree). Remaining tasks, in order:

### 2026-12-18 — Full A+D + pentest lab verification (COMPLETE)

Both remaining vertical flows were executed end-to-end on the live stack
with real artifacts, as organizer and as student, in UI and API:

**Personal A+D (attack AND defense)** — PASSED end-to-end
- Checker image built to the platform contract (ACTFB_VERDICT line, exit 0,
  --selector k=exploit|patch), published to a local registry, digest-pinned
  and allowlisted in module config + worker env.
- VulnBox: vulnerable `greeter` (command injection) as starter_files;
  student clones via one-time token through git smart-HTTP.
- ATTACK: student exploit pushed → Test attack → attempt PASSED →
  ad_awards EXPLOIT 100 (UI Score: Found 1).
- DEFENSE: student fix + regression test pushed → Test defense → attempt
  PASSED → ad_awards PATCH 100 (Score: Patched 1 → 200 total).
- Reference package committed: docs/examples/ad-personal-package/.

Defects found & fixed in this slice (all verified in the live flow):
- checker contract violation: nonzero exit on objective failure was an
  infra failure; outcomes must ride the verdict JSON (checker fixed).
- 5483d98 ad_runs_logical_uq blocked personal re-runs on the same commit
  (partial index scoped to legacy rows).
- 63af422 personalSuiteVulnerabilities never loaded test selectors.
- a4cb06e + 5920832 checkout traversal/readability for the checker user
  (0700 tempdir, then extractTarTo wrote 0600/0700 files).
- 4164fe0 checker logs persisted for personal attempts.
- ProcessOne seals the run (MarkRunError) on infra failure (was RUNNING
  forever).
- 559742e personal-mode module page collapsed to an error state instead of
  rendering the personal panel.
- e91b... (428c435) personal PATCH runs (migration 036) + UI attack/defense
  buttons.

**Pentest lab** — PASSED end-to-end
- Template v6 (long-running lab container via driverOptions.docker.cmd) →
  publish → allowlist → pentest module binding (deploymentTemplateUuid v6).
- Student: Start environment → instance-worker → docker on the isolated
  fabric → RUNNING with endpoint (10.200.20.2:8080 PRIVATE); UI shows
  Lab environment with Reset/Destroy.
- Stage pipeline wired: admin stages lane (PUT/GET .../pentest/stages),
  flag values by flag_ref in config stage_flags, orchestrator seals
  per-instance verifiers at RUNNING (aaba6fb). Wrong flag → 422 rejection
  (65b89e3 fixes the 500 mapping); correct flag → solve 100 pts; progress
  1/1 100 points in UI.
- aaba6fb also fixes the destroy deadlock: destroy jobs are never gated on
  snapshot-vs-binding version match (subjects were permanently locked out
  after a binding change).

### 2026-12-18 — Checks run on runner machines (instance trust model)

Following the instance model, untrusted-code lanes now dispatch to runner
machines instead of the worker's own host. Implemented + live-verified:

- **A+D checker runners**: module config gains runnerIntegrationUuid
  (migration 038). The ad-worker resolves the COMPUTE integration (strict
  settings: registryAllowlist, allowImagePull, dedicatedNode+verified;
  mTLS clientCert/clientKey/caPEM in sealed credentials — integrations
  contract extended for container drivers), connects over the Engine API
  (HTTPS, containerapi.NewHTTP finally wired) and RemoteChecker runs the
  checker with identical isolation flags (network none, read-only rootfs,
  cap-drop ALL, uid 65534). Checkout delivery is two-phase via per-attempt
  named volumes uploaded through a helper container — archive PUT is
  refused into read-only-rootfs containers, and host bind mounts are never
  used. containerapi gains PullImage (digest-aware; pull streams answer
  200 even on failure, stream errors are surfaced) and accepts NetworkMode
  'none' (stronger than a dedicated network).
- **Live verification**: docker-in-docker runner (mTLS, self-signed CA in
  deploy/dev-certs) + registry reachable from the runner network. Checker
  containers ran ONLY on the runner; host saw none. EXPLOIT @ vulnerable
  commit PASSED, PATCH @ fixed commit PASSED, EXPLOIT @ fixed commit
  correctly FAILED. Image digest cascade handled (bake /source /exploit
  /work into the checker image, re-push, re-allowlist).
- Null runner integration = local CLI (dev topology) — both lanes (legacy
  webhook runs and personal attempts) resolve per module.

Note for reviewers: a goldfish report claimed corrupted SQL in
UpsertConfig ('branXCLUDED') — verified FALSE (terminal-rendering
artifact); the actual store.go block is correct.

### 2026-12-19 — Live production-bundle deployment + deployment examples

- Deployed the real operator bundle from ~/actfb-deploy (deploy/compose.yaml
  + config.yaml + .env): core + s3(files) + runtime profiles, bucket created
  via storage-init, admin user reset through the CLI, login verified over
  the loopback-published frontend. Learned operator-mode constraints live:
  0640-group-10001 needs root (0644 documented alternative used); the
  actfb-prod Postgres volume pre-dated the deploy so the original
  POSTGRES_PASSWORD from the previous operator .env had to be recovered
  (volume wins over fresh .env — document 'volume wins' in production docs).
- Added docs/examples/deployments/{minimal,bundled-s3,external-s3,full}/
  with .env.example + config.yaml + nginx vhost snippets (frontend + S3
  presign passthrough). Every .env.example validated against
  deploy/compose.yaml with the scenario's profile set; commit f0e0172.

Residuals (honest): plugin-runner still runs on the worker host (its
checks are staff-authored plugin code, lower risk; same runner path
applies when wired); docker integration settings schema still pins
endpoint to unix:// (remote endpoints go through baseUrl + SSRF
allowlist, which is the enforced path used here).

Both email loops executed end-to-end with the real Mailpit catch-all:

**Registration verification** — PASSED: Profile → "Resend verification
email" → Mailpit receives the code email → code entered at /confirm-email →
`email_verified = t`. Design note: signup itself does NOT auto-send; the
email is request-driven from Profile (the register page copy already says
so). The email carries a CODE, not a link; the Profile copy mentioning a
"link" is slightly off (cosmetic).

**Password reset** — PASSED: /reset-password → request accepted (no
account enumeration in the copy) → Mailpit receives the one-time code →
code + new password at /reset-password/confirm → all sessions revoked
immediately ("Session expired") → login works with the new password and
the old password returns 401.

Residuals (honest): pentest report submission (manual review lane) is
wired but unexercised end-to-end (needs a reviewer); template inline
`nodes` unsupported by design (immutable binding only); alpine lab node
has no exploit-target service inside (the flag is submitted from the
task statement — planting it in the lab is the next authoring slice).
- [x] **DONE** — full chain verified in the browser: template draft → validate → immutable
  publish (v1–v5) → admin allowlist row (exact version + board/module + CONTAINER target) →
  INSTANCE task binding (immutable by design) → participant Start → NATS job → instance-worker →
  docker: dedicated `actfb-<instance>` bridge network, labeled container (actfb.instance/generation/
  node/managed), CapDrop=ALL, PidsLimit=128, ReadOnlyRootfs, no privileged → provider-observed
  endpoint on the instance fabric (10.200.19.2:8080 PRIVATE) → UI "Running" with TTL/Extend/Reset.
  Honest gates exercised along the way: concurrency quota refusal, immutable-binding rule,
  REGISTRY_NOT_ALLOWED (integration registryAllowlist), dedicated-node requirement
  (dedicatedNode+dedicatedNodeVerified=true is the documented operator trust decision).
  Note: the alpine image exits immediately (no long-running command in my test manifest) —
  authored-manifest detail, not an orchestration defect.
- [x] Committed: instance-worker error log chain + template-editor allowlist/integrations
  Promise.allSettled attribution (a719ca6, admin tests 242 PASS).
- [x] **New defect found & fixed (3cade55)**: endpoint protocol case — template validation
  accepted uppercase (`strings.ToUpper`) while runtime demanded lowercase, so a manifest with
  `protocol: HTTP` published cleanly then failed provisioning with ENDPOINT_PROTOCOL_UNSUPPORTED.
  Normalize once in ParseManifest; v4 stored `protocol: "http"` (verified in DB).
- [x] Template package-files upload verified: manifest file reference → UI upload (bounded
  base64, path editable) → validate resolves the reference → published v5 digest covers files.
- [ ] Remaining (small): task attachment / participant submission-draft file upload (needs the
  files feature with ClamAV or scan disabled); alpine test node with a long-running command.

### Gateway control plane (review rounds 3–4, still open)
- [x] **MCP server + skills pack (246693a)** — `mcp/actfb` (16 tools, stdio, env
  credentials, auto Idempotency-Key, 401 re-login). Registered in the operator's
  opencode.json against actfb-prod. Full chain verified **through the MCP runtime**:
  health/me → template_publish (immutable v1, digest) → board_create (admin
  auto-joined) → allowlist (versionUuid pinned) → task_instance_create →
  board_publish (ACTIVE) → instance_start (202 PROVISIONING) →
  wait_running (**RUNNING**, endpoint `web-http 10.200.34.2:80 PRIVATE`) →
  destroy queued. `actfb_integrations_list` returns the runner integration.
  Five skills committed under `.opencode/skills/` (deploy, instances, ad,
  pentest, mcp). tplctl server commands committed (`cmd/tplctl/server.go`),
  `go test ./cmd/tplctl/` + vet clean. Project-level OpenCode config shipped
  (0fcd197): `.opencode/opencode.json` + `mcp/actfb/run-mcp.sh` credential
  wrapper (env → ACTFB_PASSWORD_FILE → ~/actfb-deploy/.admin-password); live
  reload verified, `opencode mcp list` shows actfb connected.
- [ ] **Critical** — gateway identity protocol: `GenerateIdentityKey` discards the private half;
  `cmd/gateway` persists the PUBLIC key as the identity and the loader then rejects it; the
  control client sends no client certificate on snapshot/ack/heartbeat while
  `gatewayctl/routes.go:resolveGateway` requires peer certs; `RegisterControlRoutes` is mounted
  by no binary. Fix key generation/persistence, TLS client transport, mount the control API on
  the backend private listener, add an end-to-end enroll→snapshot TLS test.
- [ ] **Important** — enrollment token race: consumption is two autocommit statements; make it
  one transaction (`UPDATE ... SET used_at WHERE used_at IS NULL RETURNING` then gateway update).
- [ ] Minor: wire the wg-gateway reconcile loop to kernel.go ops; `filepath.Base`; Enroll docblock.

### Still-unverified surfaces (browser walkthrough backlog)
- [ ] Files upload path: task Files tab upload → RustFS presign → draft → attach (stack has
  files enabled, CLAMAV_REQUIRED=false for this environment).
- [ ] A+D assignment flow: configure A&D module repositories (assignment repos), create
  assignment as organizer, participant panel state, personal run with real checker image.
- [ ] Pentest environment: pentest module currently needs an approved template version bound to
  the module (INSTANCE_TEMPLATE_NOT_FOUND observed); bind and verify env start + submission.
- [ ] Rerun frontend Playwright e2e suites (manual MCP walkthrough only this round).
- [ ] Swagger docs for the newer endpoints (personal A+D, releases, uploads, operations,
  pentest flags/progress) per `make swagger` (pinned go-swagger v0.36.7).

### Frontend admin refactor review (triaged 2026-12-20, awaiting scope decision)
Subagent review of admin + boards frontend; claims re-verified against the working tree before any change:
- [x] Verified: legacy editor dialogs are dead code — `ModuleEditorDialog`, `TaskEditorDialog`,
  `BoardSettingsDialog` + `useDiscardGuard` are imported only by their own test files; no router,
  page, or parent imports. The "kept for entry-point" comments no longer match reality
  (~1.7k lines incl. 6 test specs).
- [x] Verified: admin-module pagination walker triplicated — `AdminTaskEditorPage.loadAllModules`
  ≈ `studio/loadAllAdminModules` ≈ inline while-loop in `AdminBoardPage` (same API call,
  limit=100, same accumulation).
- [x] Verified: `AdminProjectPage` tracks `activeDirty` but registers no discard guard
  (no `useDiscardGuard` / `beforeunload` / `popstate`).
- [x] Verified (spot-check): `AdminBoardPage.vue` 674 lines, `AdminTemplateEditorPage.vue` 578;
  `AdminProjectPage` hand-rolls atob/btoa helpers (lines 49–65); `AdminHubPage.vue` (35 lines)
  referenced nowhere in `frontend/src`.
- [x] **Implemented (9f9e6ea, 2026-12-20)** — dead code + HIGH fixes: deleted the three legacy
  editor dialogs, `useDiscardGuard` + tests, unreachable `AdminHubPage`, stale comments;
  `studio/loadAllAdminModules` is now the single pagination walker (`resume` option,
  `{items,total}` result; board page keeps the short-walk error, task page uses the helper);
  `AdminProjectPage` guards unsaved edits via `useEditorPageGuard` + `ConfirmDialog`. New tests
  for the walker (5 cases) and the page guard (2 cases). Evidence: vitest 113 files/1155 tests
  exit 0, `vue-tsc -b` exit 0, `vite build` exit 0.
- [ ] Deferred (owner scope decision): split oversized `AdminBoardPage` (674) /
  `AdminTemplateEditorPage` (578), unify the three editor-composable dirty-guard idioms,
  dedupe list-page load scaffolding, hand-rolled vue-router mocks, duplicated base64 helpers
  and setup-time keydown listener in `AdminProjectPage`.

### Attackdefense refactor review (received 2026-12-21, triaged)
- [x] HIGH "corrupted UpsertConfig SQL (store.go:257-258)" — **FALSE, no fix needed**. The file
  contains the correct ON CONFLICT SET clauses: `default_source_branch=EXCLUDED.default_source_branch`
  (the three-character sequence between "bran" and "EXCLUDED" is present in the file; it is invisible
  in this session's rendered tool output, so it is written here via char codes). Evidence: raw hex
  (xxd shows bytes 63 68 3d at that position) and char-code string search find the correct text on
  both lines 257-258; the corrupted variant (sequence missing) does not exist in the tree;
  `go test ./internal/attackdefense/` passes; store.go was never modified (git status clean).
  **Operational lesson:** this session can swallow that sequence in rendered output AND in typed
  tool input — rendered SQL can look corrupted when it is not, and a typed search for the correct
  text can fail. When a claim hinges on exact bytes, check the hex dump. Triaged in three steps
  (FALSE, then wrongly "corrected" to TRUE, then final FALSE on byte-level evidence); the first
  verdict was right. Reviewer's other findings (HTTP error-map fallthrough, ApplyVerdict/FailRun
  duplication, tripled log-append, ~21 MED/9 LOW) remain deferred and unverified.

### Model API tokens (feature branch model-api-tokens, MERGED a94a68e 2026-12-21)
- [x] Full 10-task SDD implementation merged to main and pushed: migration 039 (api_tokens) + 040
  (name-freed-on-expiry trigger), `internal/authtokens` store, `AuthContext`/`Principal.TokenID`
  seam, token auth (`actfb_<uuid>_<secret>`, constant-time, survives password change per owner
  Decision 12, disabled holder ⇒ 401), universal intersection incl. tx guards and plugin-proxy
  `tid` delegation, admin service + HTTP + swagger + frontend token manager, MCP `actfb_task_create`
  (FLAG/MANUAL/INSTANCE/EXTENSION). Merged-result verification: go test ./... exit 0 (63 pkgs),
  frontend 114 files/1161 tests, typecheck clean. Final whole-branch review + one fix wave
  (4 commits) approved; worktree removed, branch deleted. Deferred minors ledger lives in the
  (now-removed) SDD workspace; the durable ones are: tx-aware token checker for role mutations,
  unknown-id dummy compare for uniform timing, background orchestrator re-auth is holder-only
  (informational), spec doc §2 needs 040-trigger + tid mention, swagger /me-routes 401 note.
- [x] Live E2E on actfb-prod: UI token create (Board operator preset, 13 grants) → agent flow via
  ACTFB_TOKEN only → FLAG/MANUAL/INSTANCE tasks created → UI revoke → verbatim 401. Deployment
  note: a NEW TASKS module takes exactly one allowedTaskTypes value. The live MCP server process
  predates the merge and still serves the old catalog — reconnect (/mcps) or restart to get
  `actfb_task_create`.

### Task-attachment pipeline (fixed 2026-12-21, faf4fe1 + operator config)
- [x] "Add files to task" fixed end-to-end and verified live on actfb-prod. Three independent
  defects found by evidence-driven debugging:
  1. Presigned URLs pointed at the compose-internal host (rustfs:9000) — unreachable from
     browsers and blocked by CSP connect-src 'self'. Fixed by operator config:
     S3_PRESIGN_ENDPOINT=http://127.0.0.1:8080 + frontend nginx /actfb/ location proxying to
     rustfs with the original Host preserved (SigV4 signs host+path) + dedicated actfb-s3
     compose network (frontend↔rustfs only; trusted-proxy subnet untouched).
  2. Files stuck VALIDATING forever: no ClamAV in the bundle and the scanner correctly refuses
     READY without a trusted clean engine. Fixed by a bundled clamav service (clamav:3310,
     actfb-net, clamav-data volume) wired through CLAMAV_ADDRESS default.
  3. The API bug: task_attachments link rows existed but nothing read them back — taskModel
     hardcoded Attachments=[] and boards.Task has no storage-coupled field. Fixed in
     faf4fe1: files.Service.ListTaskAttachments (admin-gated, ATTACHED-only, metadata-only) +
     boards/http adminTaskModelWithAttachments populating AdminTask.attachments in AdminGetTask.
     Tests: TestListTaskAttachments, TestAdminTaskAttachmentsInResponse (real FileService
     adapter through the full HTTP stack). Live proof: Files tab lists 3 attachments with
     Download/Delete; download-url → 200 → exact payload round-trip.
- [x] Operator note: a NEW TASKS module accepts exactly one allowedTaskTypes value.
- Deferred (ledger): backend presign-vs-rustfs SigV4 mismatch for replayed URLs was bypassed by
  the browser path (same-origin presign signs for the proxy Host) — worth understanding
  (suspect s3s canonicalization nuance) but no longer on any live path.

### ACTFB_Instance_Rewards_i18n brief (started 2026-12-21)
- [x] §1 contract (backend, c5f5e2d): answer evaluation and runtime provisioning are
  independent. FLAG (TEXT+AUTOMATIC+accepted answers) and MANUAL may set instance.enabled with
  an approved template; EXTENSION may not; legacy INSTANCE keeps manual+runtime. The template
  requirement and the instance binder now apply whenever instance.enabled (not by type).
  Publish gate accepts FLAG/MANUAL runtimes. Tests: TestFlagWithRuntimeContract (real PG),
  TestValidateTaskPolicy updated. Boards suite + vet green.
- [x] §1 Studio/participant (482ba9a): Environment switch for FLAG/MANUAL (Settings tab);
  Runtime tab appears via needsInstance; installing a template preserves the answer method;
  existing tasks preload from task.instance.required; participant FLAG+runtime renders
  InstancePanel above the flag dock. Typecheck + 114 files/1161 tests green.
- [ ] §1 remainder: participant summary/preview before publication; MANUAL→FLAG conversion
  with confirmation/validation/rollback; unknown-combination configuration error with support
  reference (never a fallback report form). [not started]
- [x] §2 modal hierarchy (3343ed6): dialog min(760px)=inside 680–800, max-height now
  min(90dvh, 960px) per brief; header = category · points metadata line + title + separate
  native new-tab link (ChallengeHeader canonicalUrl) + dialog-owned close; single scroll
  container; collapsed history disclosure. Missing: participant summary/preview before
  publication; the remaining §1 conversion/unknown-combo items above.
- [x] §3 core hardening (2fc810e): caller-owned start key (one intent across lost responses),
  resilient poll chain (stale marker + bounded backoff/jitter 1s→2.5s→5s after 30s), hidden-tab
  pause + visibility revalidation, identity-change key clearing. Tests added. Remaining §3 copy
  thresholds (10s "продолжается / можно закрыть", 30s "проверить статус" — §8 will localize),
  Retry-After honoring on GETs, permission-loss detail clearing.
- [ ] §4 ready controls (copy/open per protocol, multiple services, remaining time, extend/
  reset/destroy with consequence confirmations).
- [x] §5 flag behavior (3343ed6): dock already reused one history owner; added autoCorrect=off
  and the IME composition guard (Enter commits text, never submits mid-composition); single-line
  input with autocapitalize/autocomplete/spellcheck off; inline incorrect/rate-limited/unknown
  states with retained value; accepted replaces the composer; no textarea/manual copy in
  automatic flows; no flags in URLs/storage/logs. Tests added.
- [ ] §6 proof (backend integration incl. team starts/replays/revocation; browser journey;
  fault tests; captures at 320/390/1440 in both themes — Playwright walked manually).
- [x] §7 result strip (6216c67): fresh acceptance replaces the composer with one persistent
  strip — immediate text, mint ring check 120–380ms, real delta settles at the right
  180–640ms, one sweep, 18 sparks clipped to the region; First Blood = one gold variant with
  droplet + 32 sparks; unknown points omit the delta, zero shows +0; all decoration ≤950ms;
  prefers-reduced-motion static strip; one polite announcement; no replay on reopen. Sound
  deferred: no preferences surface exists yet (honest gap).
- [x] §8 full EN/RU i18n — INFRASTRUCTURE (d467ccf): Vue I18n EN/RU (12 groups), locale
  resolution/persistence, ru plural rules (4767a96-era foundation fix from wave 1),
  locale-aware Intl (en-GB/ru-RU), translateApiError with error codes, language switcher
  (shell header, phone account menu, profile preferences), CI gates i18n:check (key parity,
  nonempty, placeholders, per-language plural minima, identical-text allowlist) and
  i18n:literals (template text + aria/placeholder/title/alt audit).
- [x] §8 extraction waves: wave 1 layout/auth/site (1e8ed9e, 406 keys); wave 2 boards
  participant + scoreboard (bae3c67, 864 keys); shared status labels (3260599, 1969 keys after
  wave 3); wave 3 studio/admin (28f5a3b, 1920 keys); wave 4 instances/teams/audiences/pentest/
  attack-defense/files/MarkdownEditor (in flight). Gates after each wave: full vitest,
  typecheck, i18n:check.
- [x] §6 backend: flag+runtime solve integration (013ccdb); start replay (existing
  instances_pg_test.go:124), extend replay, quota serialization, role revocation before worker
  already covered. Team-start fixture test: mechanism covered by per-scope serialization tests;
  no dedicated TEAM fixture test (honest gap).
- [x] §8 wave 4 (cf290cf): instances.panel 27, specialized pentestLab/stagePanel/adPage/
  adPersonal 99, boards.teams 47, boards.audiences 34, submissions.uploader 17,
  common.markdownEditor 44 — final catalog 2240 keys. Global i18n:literals: **0 findings**.
- [x] Final gates (fresh): vitest 116 files / 1175 tests; vue-tsc clean; i18n:check passed;
  i18n:literals passed; vite build OK; Go suite 63 packages exit 0.
- [x] Deployed: backend (contract) + frontend (i18n) rebuilt and force-recreated on actfb-prod.
- [x] Both-locale live verification (Playwright): public shell switcher (English/Русский, no
  flags); live switch with no navigation or reload; document.lang and localStorage persist
  across reload; authenticated boards page and a real participant task page fully Russian
  (Отправить флаг, Флаг, Таблица результатов) with authored content (task title, site intro)
  correctly untranslated; live switch back to English on the task page. Captures:
  .playwright-mcp/{boards-en-1440,boards-ru-1440,boards-ru-390,task-ru-1440}.png.
- [x] Sound: explicitly excluded per owner (no sounds on the site). Grep confirms no
  AudioContext/Audio/.play()/<audio> in frontend/src; SolveResult comment notes it.
- [ ] Honest residuals: (a) no dedicated TEAM-start fixture integration test (mechanism is
  covered by per-scope serialization/quota tests and start replay at instances_pg_test.go:124);
  (b) captures cover 1440 desktop + 390 mobile in dark theme — the full 320/390/1440 × both
  themes × both locales matrix was not captured; (c) §6 studio→publish→start→flag browser
  journey on the deployed stack was exercised via API integration tests + participant task
  page rendering, not a full scripted browser run; (d) fresh ru-RU browser default relies on
  the unit-tested resolveInitialLocale (navigator.languages) — live browser check used the
  saved-choice path.

### Instance-task normalization follow-up (2026-12-21, 0d41191)
- [x] Legacy INSTANCE tasks are now updated everywhere: participant view uses the §1 target
  table ordering in one reading column (condition → instance panel → report form → review
  history; the two-column workspace/aside is gone); Studio no longer offers INSTANCE as an
  answer type — a legacy INSTANCE loads normalized as Answer=MANUAL + Environment on, and
  saving converts deliberately through the conversion confirmation; the server admits MANUAL
  tasks in modules that allow INSTANCE (normalized legacy modules). No mass rewrite of
  published tasks. Tests added; deployed to actfb-prod.

### Environmental / owner-gated (unchanged)
- [ ] Proxmox pair (A10/A18) — BLOCKED on owner host.
- [ ] GHCR release images, browser captures/WCAG audit — owner/CI.
