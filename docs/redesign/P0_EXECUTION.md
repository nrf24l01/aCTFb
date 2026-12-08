# Redesign execution — P0 and reference P1

Base: `48189aab1abb99322cae7fc5e49ad842c918101d`, 2026-12-07.
Initial tree: untracked `artifacts/`, `docs/redesign/`, `task.tar`; preserve these owner inputs.

## Plan and gates

The supplied pack is the approved implementation direction; no new API design is authorized.
Use Industrial semantic tokens and a neutral alternate fixture, a compact participant header,
and one persistent module workspace around the existing task reader/composers.
The split is a reference implementation, **not visual acceptance**. A modal may be better for
short tasks but obscures category context and constrains long prose. Evaluate with actual
short/long task screenshots before propagating either pattern. Keep existing task URLs.

| ID | Owner / scope | Dependency | State / acceptance |
|---|---|---|---|
| P0 | primary: contracts, baseline, local test environment | none | implemented: source/contract map, baseline, fresh migrations v20 and health/readiness |
| T1 | BobrSeek: theme CSS/registry/main/font dependency + tests only | P0 source audit | implemented/verified `ses_daef97b35ffeNzRs026WHbVoNL`: both complete themes, local fonts, validated IDs |
| T2 | BobrSeek: ModulePage/useModuleTasks, TaskCard, grouping + tests | P0 source audit | implemented/verified `ses_daef949eeffexLeIKWzNwo4IsB`; page/composable separated, real categories and honest paged search |
| T3 | primary: participant shell, persistent route workspace, task lifecycle + tests | T1/T2 integrate | implemented/verified: URLs, Back/Forward, stale-read guards, existing FLAG retry preserved |
| V1 | primary + independent reviewer: live browser evidence | T1/T2/T3 | functional reference verified, review approved `ses_daef12e91ffeFVLIpcOJTMpzyt`; owner visual approval remains pending |

Workers share this checkout with exclusive write scopes. No commits, backend/API changes,
production containers, deployment, or destructive migrations. Primary owns integration.
Exact model catalog lookup verified `bobr-cli-proxy/deepseek-v4.1-flash` (BobrSeek v4.1 Flash);
both implementation sessions explicitly selected this model. `ali` itself was not available.

## Baseline commands actually run

- `git rev-parse HEAD`, `git status --short`: base and initial tree above.
- `go version`: `go1.27.4-X:nodwarf5 linux/amd64`; `bun --version`: `1.4.5`.
- `go test ./...`: PASS (conditional external tests may skip without datasource env).
- `go vet ./...`: PASS.
- `cd frontend && bun run test`: PASS, 49 files / 452 tests, 9.03s.
- `cd frontend && bun run build`: PASS (vue-tsc + Vite); existing lazy MarkdownEditor
  504.07 kB warning, 159.13 kB gzip.
- Logs: `/tmp/opencode/actfb-redesign-{go-test,go-vet,unit-before,build-before}.log`.

## Route/component and contract map

| Routes / features | Current implementation / source |
|---|---|
| public/auth/profile | router public/bare metadata, in-memory session, shared single-flight client |
| `/boards`, `/boards/:boardUuid` | BoardsPage / BoardPage, real discoverable/joined lists, code-only enrollment |
| module and task URLs | ModulePage / TaskPage currently separate route components; pagination + completion already server-backed |
| task submit/history | FlagSubmitForm, ManualSubmissionForm, SubmissionHistory; preserve memory-only attempt/idempotency and write-only flags |
| scoreboard | ScoreboardPage/Table, canonical place/subject/score; hidden rating is an actual denial |
| scoped staff/admin | BoardStaffPage, AdminBoardPage and feature admin pages; live board permission metadata |
| specialized modules | PentestPage, ADModulePage, runtime/file APIs, plugin iframe/trusted host; no redesign in P1 |
| foundations | AppShell (212px sidebar), PageContainer container queries, style.css Rosé Pine, IBM Plex Mono |
| API | shared/types/api.ts mirrors Swagger; shared/api/client.ts owns auth, errors, retries; feature APIs own paths |

## Contract gaps and decisions

| Feature | Actual evidence | Decision / owner / check |
|---|---|---|
| category grouping | Swagger TaskListItem.category required; real list DTO includes it | frontend only; stable first-seen category order, no title inference; grouping tests |
| search | participant task GET supports paging/completion, **not query search** | search loaded authorized titles/categories, explicitly label partial pages; no fake global results |
| progress/score | Module.taskProgress optional unfiltered aggregate; no module score field | preserve aggregate; do not sum visible task points or invent module rank |
| task access | preview and canParticipate required read projections | retain composer/history participation gates and server checks |
| matrix/history | ScoreboardItem has place/subject/score only | blocked for P3 extension; backend contract proposal requires separate approval |
| manual review | AdminSubmission has nullable text/files; real review API already exists | not missing by assumption; defer redesign to P4, retain current implementation |
| capabilities | optional feature services and actual errors | no inference that any 404 means disabled; retain existing boundaries |
| theme config | no approved server theme preference contract | validated local theme ID only; alternate fixture, no arbitrary CSS |
| native module format | newly created TASKS module requires exactly one native task type | fixture uses separate FLAG/MANUAL modules; preserve existing mixed legacy read behavior, no backend changes |

Historical specifications describe older first-slice restrictions (e.g. no TEAM/MANUAL) that
the current checkout has since implemented. Current Swagger/code prevail. The architecture
diagram is an older infrastructure sketch, not permission to move untrusted code into HTTP.
Proxier palette/sidebar/mono-only guidance is superseded by this pack; non-visual invariants remain.

## Integrated reference evidence

- Real local PostgreSQL 18/backend: migrations through **20**, `/health` = `ok`, `/ready` = `ready`,
  operator CLI admin bootstrap. Existing `actfb-prod-*` containers were not mutated.
- Real Chromium 158.0.8127.107, headless Linux: `frontend/e2e/redesign-workspace.spec.ts`;
  actual API-created fixture, 40 FLAG tasks/eight categories, separate MANUAL pending state.
- **18 screenshots** under `artifacts/redesign-p1/`; metadata `captures.json`,
  captured source hashes `source-sha256.txt`. These identify a working-tree patch on the base SHA,
  not a new commit. See `P1_REFERENCE_REVIEW.md` for baseline mapping and CTFd modal comparison.
- Verified wrong/correct flag, canonical score, history/progress/tile refresh, route-composer reset,
  direct reload, Back/Forward, close focus and grid-scroll restoration, atomic post-submit refresh,
  mobile contextual scoreboard and real 404. A 300ms task-GET delay uses the real unmodified response
  and verifies the selected tile remains visible after grid reflow.
- Independent review initially found over-broad split propagation; resolved embedded presentation uses
  only the authorized task read's **FLAG** type. The later user-reported blink fix permits the exact
  current-scope authorized list item's FLAG type to reserve **empty loading geometry only**; it never
  authorizes content, composer, history or participation. Unknown/non-FLAG keep full reader composition.
  Expand is absent below 1200px.
- Review's later hidden-scroll-reset hypothesis was checked rather than accepted blindly:
  actual Chromium retained offset 120 across a 500ms `display:none` interval (hidden getter was 0).
  The demonstrated defect was row relocation from grid reflow. The architect selected a one-shot
  selected-tile anchor when the authorized split opens, retaining the original offset for close.
  The delayed real-browser test failed with viewport ratio 0 before that correction and passes after.
  Reviewer explicitly corrected the mechanism and approved the chosen strategy/content.

### Changed components/files

- Guidance/evidence: `AGENTS.md`, `aCTFb_CODEX_TASK_v4.md`, `docs/frontend.md`,
  `docs/implementation-plan.md`, `docs/redesign/P0_EXECUTION.md`, `P1_REFERENCE_REVIEW.md`.
- Theme: `frontend/src/style.css`, `src/main.ts`, `src/shared/theme/**`,
  `frontend/package.json`, `frontend/bun.lock`.
- Shell/routing: `src/app/router/index.ts`, `src/components/layout/AppShell.vue`,
  new `ParticipantHeader.vue`/test, new `features/boards/pages/ModuleWorkspace.vue`/test.
- Workspace: `ModulePage.vue`/test, `useModuleTasks.ts`, `TaskCard.vue`/test,
  `TaskPage.vue`/test, new `taskGroups.ts`/test.
- Browser verification: `frontend/e2e/redesign-workspace.spec.ts` and local evidence artifacts.
- **No backend, Swagger, generated DTO, migration, shared API client, answer checker,
  Markdown editor/renderer, runtime, plugin or deployment semantics changed.**

### Reproduce the reference browser check

Supply a disposable real backend and an authorized fixture admin; never target production:

```sh
cd frontend
ACTFB_REDESIGN_E2E=1 \
E2E_BASE_URL=http://127.0.0.1:<vite-port> \
E2E_API_URL=http://127.0.0.1:<backend-port>/api/v2 \
E2E_ADMIN_USERNAME=<local-test-admin> E2E_ADMIN_PASSWORD=<private-test-password> \
E2E_CHROMIUM_PATH=/usr/bin/chromium \
bun run test:e2e -- e2e/redesign-workspace.spec.ts --project chromium
```

Fixture accounts/boards/tasks are created through the real admin API; flags remain in test-process
memory only. Browser tracing/video are disabled for this test so request payloads are not retained.
Only non-sensitive fixture IDs/routes and cleared-form screens are captured.

### Final checks actually run

| Command | Result |
|---|---|
| `go test ./...` / `go vet ./...` | PASS baseline; external opt-in suites are not implied |
| real backend boot + fresh PostgreSQL 18 / Goose | PASS through v20; health/readiness and admin bootstrap |
| `cd frontend && bun install --frozen-lockfile` | PASS, no changes |
| `bun run test` | PASS **55 files / 511 tests**, final integrated revision, 10.83s |
| `bun run build` (vue-tsc + Vite) | PASS, Vite 1.15s; existing lazy MarkdownEditor chunk warning 503.95 kB / 159.07 kB gzip |
| opt-in `redesign-workspace.spec.ts --project chromium` | PASS **1 real-browser journey**, 13.6s test / 14.6s total; explicitly drives all four widths |
| `git diff --check` | PASS |

Final browser run was after the behavior-preserving `useModuleTasks.ts` extraction, not based only
on worker narration. Screenshots, metadata/source hashes and sanitized command logs are retained under
`artifacts/redesign-p1/`. No commits, push, production deploy, new migration or production mutation.
After verification the two owned local service process groups and disposable PostgreSQL container/volume
were stopped/removed, and temporary app/test credentials were deleted. Captured fixture URLs are therefore
evidence identifiers, not a still-running deployment. Production containers were left untouched.

### Remaining gates / next slice

**Partial, not full redesign acceptance:** reference screenshots need owner review. Split versus modal
is a documented pattern comparison, not a conducted user-preference trial. Broader auth/admin/editor
and legacy desktop geometry/palette browser suites were not blanket rebaselined or claimed passing.
Full WCAG/assistive-tech, performance profiling, touch keyboard and a two-hour solving trial are pending.
Direct-link grid anchoring when the task resolves before the grid, and resize anchoring across 1200px,
remain non-blocking visual polish; direct task content and access checks work.

Next: owner reviews the P1 references, then authorize the next participant-completion slice.
Scoreboard matrix/history remain contract-gated P3 work, not fake placeholders in this slice.
