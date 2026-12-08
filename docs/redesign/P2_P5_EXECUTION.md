# Remaining redesign slices — execution ledger

Base commit: `48189aab1abb99322cae7fc5e49ad842c918101d`, plus the accepted-for-continuation
working-tree P1 fixes identified by `artifacts/redesign-density/source-sha256.txt`.
Owner requested continuation through the roadmap after interactive P1 feedback. This authorizes
further implementation, not a claim that every final screen is visually approved.

Baseline: 56 frontend files / 515 tests, typecheck/build and real reference browser journey pass;
P1 evidence and previous limitations remain in the earlier records. Preserve all existing edits and
owner inputs. Shared checkout; no commits/push/deploy/production mutation.

## Shared decisions and contracts

- Current Swagger, live scoped RBAC, native module formats, existing client/session, write-only
  answers, idempotency, safe Markdown, provider and plugin boundaries remain unchanged.
- No invented capability, scores, matrix/history, or mock production result. Ranking currently exposes
  only canonical `place/subject/score`; matrix/history/module ranking need separate additive approval.
- Main owns router, AppShell/ParticipantHeader, shared layout/style, API/type contracts, integration
  tests/evidence and this ledger. Workers do not edit those files.
- Reuse installed shadcn primitives and the existing shared Markdown editor/payload builders.
  No new component library/dependency or arbitrary theme CSS. All feature colors semantic.
- Additive task editor route contract (main wires after integration):
  `/admin/boards/:boardUuid/modules/:moduleUuid/tasks/new`,
  `/admin/boards/:boardUuid/modules/:moduleUuid/tasks/:taskUuid/edit`.
  Existing URLs/dialog entry points must remain compatible. No API additions for these routes.
- The participant reference split stays FLAG-only; specialized formats retain their real full
  workflows. No global selection cache or answer/token/credential persistence.

## Initial dependency graph and ownership

| ID | Outcome / owner / exclusive write scope | Depends | State / gate |
|---|---|---|---|
| CATALOG | participant catalog/board module selection; worker: boards/pages/{BoardsPage,BoardPage}, components/{BoardCard,ModuleCard}, associated tests/new colocated helpers | P1 | IMPLEMENTED `ses_dade1fa0bffePORqlbxQfzjyHz`; integration/review/browser gates next |
| ACCOUNT | auth/public/profile/appearance; worker: auth/pages/**, new auth/components/AppearanceSettings*, site/pages/LandingPage + associated tests only | P1 theme API | IMPLEMENTED `ses_dade1aa24ffeNYmBmT7XNPfL5w`; integration/review/browser gates next |
| RANKING | canonical scoreboard; worker: boards/pages/ScoreboardPage, components/ScoreboardTable + tests/new scoreboard helpers only | P1 | IMPLEMENTED `ses_dade15abcffePzYglFE9HJdYQ8`; integration/review/browser gates next; matrix/history remain blocked |
| STUDIO | scoped board content/authoring/review; worker: admin/pages/AdminBoardPage, new AdminTaskEditorPage, components/{AdminModuleSection,TaskEditorDialog}, new studio/task-editor helpers, boards/components/ReviewSubmissionsPanel + associated tests | P1 + shared route contract above | IMPLEMENTED `ses_dade0fc88ffewyBDwcejiB4VJ9`; task routes integrated; independent review and browser gates next |
| BOARD-EDITORS | dedicated board/module editor pages with existing shared forms; worker owns BoardSettingsDialog/ModuleEditorDialog and new pages/helpers plus Studio entry links only | existing forms + current Studio interface available | IMPLEMENTED `ses_dadd06394ffeWKmQsKvBH0dE4O`; routes wired by main; same-record dirty-guard fix `ses_dadd06394ffeWKmQsKvBH0dE4O` round 2 |
| PLATFORM-UI | global operator pages (users/groups/integrations/templates/instances/plugins/site) excluding main-owned AdminBoards/shell | existing operator APIs | IMPLEMENTED `ses_dadd835caffeczOqMv3KXd8GWu`; one blocking review finding fixed by main |
| PLATFORM | main: global admin navigation/pages, specialized participant formats and remaining staff/access composition | above contracts; non-overlapping | IMPLEMENTED |
| VERIFY | main + independent reviewer: integration, regression migration, actual browser screenshots, keyboard/overflow/theme checks | all implemented slices integrated | PARTIAL: new real-backend journey PASS; legacy `desktop-workspaces.spec.ts` geometry gate not migrated yet |

Use verified `bobr-cli-proxy/deepseek-v4.1-flash` for native workers. Their implementation is not acceptance:
main inspects diffs and runs fresh checks; risky lifecycle/auth/editor/review changes require independent review.

## Explicit gates / unresolved scope

- Matrix, canonical module ranking, score event history, first blood, trends and projector semantics:
  **blocked on approved additive API contracts**, not silently manufactured.
- No real remote provider/cluster credentials or plugin production topology are introduced by visual work.
  Existing real disabled/error/capability states remain truthful.
- Full legacy geometry/palette browser assertions must be migrated to the new approved composition,
  not blanket snapshot-updated; shared editor/security regressions must continue to pass.
- Record each integrated outcome, actual checks, screenshots and remaining limitations below.

## Integration observations

- Fresh Go test/vet pass. Main-owned shell navigation tests (4), AdminBoards search test (1) and
  Staff scoped-reader/selected-area tests (2) pass. Global admin root now redirects to real Boards.
- The legacy Markdown Chromium gate initially passed 44/46: two failures were its hardcoded old
  Rosé Pine link RGB. The migrated assertion checks the exact active `--link` token **and**
  ≥4.5:1 rendered contrast on both Industrial and Graphite; security/typography checks retained.
- Main identified and fixed the existing module-only reviewer rejection in the staff page:
  page eligibility now includes actual module submission-read permissions, with only authorized
  work-area tabs mounted. Route/account loads clear stale private state.
- Independent review **APPROVED** the participant/account/ranking/staff/manual/native-key/shell
  revision (`ses_dadcaaca0ffeTzG0j4bW9d8PKv`). Its four non-blocking observations were resolved by
  main: the Studio Settings link now targets the dedicated page, `canOpenStaff` also admits
  module-scoped reviewers, and the scoreboard "not joined" copy is accepted as the real
  `BOARD_ACCESS_DENIED` contract (backend does not distinguish revocation).
- Independent review of the operator/editor/review revision returned **CHANGES_REQUIRED** for one
  blocking defect: editing an integration always sent `settings: {}` and a blank
  `instancePublicationPolicy`, which the backend *replaces*, silently erasing stored provider
  settings and the public endpoint policy. Main fixed it with per-block dirty baselines, truthful
  "kept unless changed" copy, a `publicationPolicyConfigured` hint and a regression test
  (`AdminIntegrationsPage.test.ts`, 10 tests). The reviewer's other observations were
  display-only/low-severity and are recorded, not silently "fixed".
- The same reviewer confirmed 404 is never rendered as "feature disabled", preview/plan never
  applies, versions stay read-only, `kind` ≠ `driver`, credentials are write-only, plugin grants stay
  explicit and review verdicts require real evidence.
- **Root-cause visual defect found by the real journey:** the installed shadcn-vue `Tabs` primitives
  style orientation through `data-horizontal:`/`data-vertical:` variants, but Tailwind v4 has no such
  variants and Reka exposes `data-orientation`. Every `Tabs` root therefore stayed a row: the tab list
  stretched to the panel height and its triggers covered the authoring footer, so a real 320px click on
  Cancel hit the Settings tab (Playwright reported the interception; the earlier run hung for six
  minutes on the same cause). Registered the two `@custom-variant` shims in `style.css` and let the
  wrapping tab lists grow (`h-auto!`). Verified in the browser: tabs are now a column, the list wraps to
  two rows at 320px and the footer is clickable. No component was patched individually.
- Native PENTEST/AD pages were re-checked against the semantic tokens (status pills, readable section
  headings, collapsed checker summaries) and the AppShell remounts them per board/module so their
  polling cannot outlive the module; the FLAG workspace is not keyed and stays persistent.
- **Real-backend authoring gate added** (`e2e/redesign-authoring.spec.ts`): the dedicated board and
  module editors create and update real records through the documented admin API, the module editor's
  dirty guard blocks a real navigation and keeps the draft, and the Studio content list shows the
  result. The same file smoke-tests every migrated operator page against the live backend at 1440 and
  390: users, access groups, templates and site must load real data; integrations, instances and plugins
  must show the backend's actual 404 state because those adapters are intentionally not mounted while
  their operator flag is off (no fake empty catalog). All four assertions pass.
- **Known contract gap (not silently patched):** a disabled subsystem answers `404 Not found` instead of
  `FEATURE_DISABLED`, so the operator pages can only report the real 404 with Retry — they must not
  invent a "disabled" badge. A truthful "feature disabled" state would need a capability signal or an
  additive backend response; that decision is the owner's.

### Docker runner verification (runtime + integrations enabled in the disposable preview)

The preview backend was restarted with `deployment.enabled`, `integrations.enabled`, a credential key and
a JetStream NATS container; the real `cmd/instance-worker` (the trusted runner) was started against the
same DB/NATS. No production process, DB or credential was touched.

- **Real runner probe:** the worker starts with `drivers: 5` (docker, podman, proxmox, kubernetes,
  kubevirt) and, asked over the real NATS test subject, answered
  `{"ok":true,"message":"connection succeeded"}` for the local Docker Engine socket.
- **Through the product API:** `POST /admin/integrations/{id}/test` returned `200 {"ok":true}` and the
  integration status became `CONNECTED` — a full backend → NATS → worker → Docker Engine → backend path.
- **Fixed a real backend defect found by that path:** `TestConnection` required a stored credential row,
  so a socket-local Docker/Podman integration (which legitimately has no credentials) could never be
  tested. `credentiallessProvider()` now lets exactly those types reach the worker; remote providers
  still require credentials. Regression test
  `TestIntegrationCredentiallessDockerCanBeTested` runs against real PostgreSQL and passes.
- **Settings/publication preservation proven live:** an integration configured with
  `settings` and a `instancePublicationPolicy` was renamed through the real Integrations page; afterwards
  the DB still held the same settings JSON and policy, and `publicationPolicyConfigured` stayed `true`.
  This is the end-to-end proof of the earlier review fix.
- **Template path:** create → `draft/validate` (`valid: true`, no findings) → `draft/preview` (plan with
  the container node and its PRIVATE endpoint) all passed for a docker-backed OCI template.
- **Defect still open (backend contract):** `GET /admin/instances` without a board filter returns
  `500 INTERNAL_ERROR "authorization failed"` while the same call with `?boardUuid=…` returns `200`.
  Swagger documents this as an ADMIN inventory with optional filters. Cause: `AdminList` passes an empty
  scope to the board-scoped `module.instances.admin`, and the authorizer returns `ErrInvalidScope`, which
  the service maps to a 500. The Instances page therefore shows a truthful error instead of data on a
  runtime-enabled deployment. Correcting it needs a product decision: either an additive global
  `platform.instances.admin` permission, or the same global-admin marker the boards service uses
  (`board.create` via `isAdmin`). No contract was invented unilaterally.
