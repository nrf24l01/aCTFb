# aCTFb quality pass v3 — execution report
## Baseline and authority

Owner-supplied v3 specifications: [docs/quality-pass-v3/README.md](docs/quality-pass-v3/README.md).
Checkpoint commit: `0ce4a05` (previous implementation, before v3). No screenshots, archives or temporary files were committed. No push.

Fresh baseline: frontend **87 files / 772 tests PASS**, typecheck/build PASS (existing editor chunk warning); `go test ./...` and `go vet ./...` PASS (Go reports cached packages explicitly). These checks establish baseline only, not v3 acceptance.

Current source is partially implemented. The latest modal-first direction replaces split; no automatic owner approval is claimed.

## Latest recheck — 2026-12-10

**Changes required were implemented; not full UI acceptance.** The requirement-by-requirement
assessment, reproduced defects, fixes, remaining priorities and fresh commands are in
[UI_RECHECK_2026-12-10.md](docs/quality-pass-v3/UI_RECHECK_2026-12-10.md).
The historical tables below are not evidence that every v3 gate has passed.

Two main-agent fix rounds ran on 2026-12-10:

- **First recheck round:** principal-scoped module/task invalidation, stale open-task
  revalidation, three editor save/dirty races, tablet Scoreboard navigation, undersized
  writing canvases, ordered-list numbering, silently incomplete review results, prohibited
  review copy and flag validation input loss.
- **Second fixes round** (ledgers: [REMAINING_FIXES_PLAN.md](docs/quality-pass-v3/REMAINING_FIXES_PLAN.md)):
  operator unsaved-work protection (`useEditorPageGuard`, submitted-revision preservation),
  complete discovery pagination (admin board modules, access groups, review queues per
  source, admin users) with no silent module substitution, cross-tab session coordination
  (`sessionCoordination.ts`: Web Locks + BroadcastChannel + storage fallback, no-secret
  events; client/session generation guards), answer-replacement confirmation, own manual
  evidence display, secondary UI (mobile users, YAML gutter, duplicate Studio entry,
  recovery copy, legacy-policy copy), IME guards and an axe-core accessibility gate.

Fresh checks for the final state: **114 frontend files / 1135 tests**, typecheck and
production build, `go test ./...` (50 packages) + `go vet ./...` clean, real-backend
workspace/resume journeys (**2 passed, 25.8s**), matrix/accessibility/secondary/
session-tabs/compliance/primitives suites (**8 passed, 1 project-guarded skip**).
Combined multi-spec runs can still trip the per-IP `/auth/refresh` limiter; the shared
sign-in helper honors confirmed 429s via `Retry-After` only. Per-suite runs are the
honest green path.

Still unverified, recorded honestly: physical keyboard/mobile IME on real devices,
screen-reader walkthrough, INSTANCE/provider lifecycle acceptance, owner visual
approval, WCAG certification.

**2026-12-11 additions:** the review-verdict end-to-end journey is now automated
(`quality-v3-review-verdict.spec.ts`, real backend, 1 passed) and it exposed a real
backend defect — the review queue showed a permanent partial-load error on boards
without pentest modules — fixed in `internal/instances/pentest_query.go` with a
failing-first regression test; clean-env `go test ./...` 50/50 + vet clean. A fresh
44-capture evidence pack of the final state (both themes, nine widths, real fixture
verdicts, 0 runtime errors/overflows, sha256 + manifest) is under
`artifacts/v3-pack-2026-12-11/` with live verdict-journey captures in
`artifacts/ui-fixes-2026-12-11/review-verdict/`; both remain local and uncommitted.

The 288-image pack records `eb99e89`, not the later fixes. Supplemental component and
real-journey captures are local under `artifacts/ui-recheck-2026-12-10/`,
`artifacts/ui-fixes-2026-12-10/` and `artifacts/ui-fixes-2026-12-11/`; artifacts,
credentials and archives remain uncommitted.
## Execution

Single ownership/dependency ledger: [EXECUTION.md](docs/quality-pass-v3/EXECUTION.md).
The prior implementation delivered modal/standalone tasks, dense Studio, shared feedback and
the authorized board matrix. Prior scoped reviews and browser journeys passed, but the
2026-12-10 recheck found additional lifecycle, dirty-state and secondary-screen gaps.
Canonical full history/module ranking remain unavailable, not fabricated.
## Historical requirement traceability (superseded by the 2026-12-10 recheck)

“Unverified” means not yet accepted against the v3 requirement, not proof the existing mechanism is broken.

| ID | Requirement | State | Evidence / next gate |
|---|---|---|---|
| V01 | Palette: neutral structure, selective olive | Unverified | `01_VISUAL_SYSTEM.md`; associated implementation + relevant real tests required |
| V02 | Typography | Unverified | `01_VISUAL_SYSTEM.md`; associated implementation + relevant real tests required |
| V03 | Layout rhythm | Unverified | `01_VISUAL_SYSTEM.md`; associated implementation + relevant real tests required |
| V04 | Controls (must implement in primitives and prove with a component specimen) | Unverified | `01_VISUAL_SYSTEM.md`; associated implementation + relevant real tests required |
| V05 | Component inventory / anti-AI audit | Unverified | `01_VISUAL_SYSTEM.md`; associated implementation + relevant real tests required |
| U01 | Shell: simplify navigation | Unverified | `02_PARTICIPANT.md`; associated implementation + relevant real tests required |
| U02 | Boards: optimize arrival, not browsing database | Unverified | `02_PARTICIPANT.md`; associated implementation + relevant real tests required |
| U03 | Board: a module selector | Unverified | `02_PARTICIPANT.md`; associated implementation + relevant real tests required |
| U04 | Module grid: highest priority | Implemented; measured, visual approval pending | Real 80/150-task fixture: 1440 first category y=219.5px, 6×225.3px columns, 84px tiles; 320–3840 no document overflow |
| U05 | Opened task: modal-first, standalone on demand (OWNER DECISION) | Implemented; lifecycle review pending | Real modal 680–800px width, 20 stable cycles, Back/Forward/reload, native new-tab canonical task solve |
| U06 | Task content and submission composer | Unverified | `02_PARTICIPANT.md`; associated implementation + relevant real tests required |
| A01 | Studio navigation: one source of truth | Unverified | `03_STUDIO_ADMIN.md`; associated implementation + relevant real tests required |
| A02 | Studio Content: rebuild, not patch | Implemented; measured, mutation browser gate partial | 150-task fixture: 44px desktop rows, 12 visible at 1440×900; real 69px mobile list rows at 390/320; no document overflow |
| A03 | Board and module editor | Unverified | `03_STUDIO_ADMIN.md`; associated implementation + relevant real tests required |
| A04 | Task editor | Unverified | `03_STUDIO_ADMIN.md`; associated implementation + relevant real tests required |
| A05 | Review workspace | Unverified | `03_STUDIO_ADMIN.md`; associated implementation + relevant real tests required |
| A06 | Staff, access, users, groups | Unverified | `03_STUDIO_ADMIN.md`; associated implementation + relevant real tests required |
| A07 | Integrations, instances, plugins, templates, site editor | Unverified | `03_STUDIO_ADMIN.md`; associated implementation + relevant real tests required |
| S01 | Layout and interaction | Implemented; measured, visual approval pending | Independent review APPROVED after contiguous grouping/sort fixes; post-fix real browser verifies Enter/Space/aria-sort, page-scoped canonical places, mobile opt-in, 150/81 task pages and pinned identity |
| S02 | Data discovery and additive contract | Implemented; backend review approved | `SCOREBOARD_CONTRACT.md`; fresh real PostgreSQL service/HTTP tests; frontend lifecycle review active |
| S03 | Real history and presentation | Unverified | `04_SCOREBOARD.md`; associated implementation + relevant real tests required |
| S04 | Efficiency and validation | Partial; real sparse stress PASS | 100/500 real subjects ×150 tasks, bounded 50-row/150-column response; 7,500 rendered cells; vertical task header pin verified. Fully solved/dense response not benchmarked |
| E01 | One normalized error model | Unverified | `08_ERROR_HANDLING_AND_FEEDBACK.md`; associated implementation + relevant real tests required |
| E02 | Placement, persistence and priority | Unverified | `08_ERROR_HANDLING_AND_FEEDBACK.md`; associated implementation + relevant real tests required |
| E03 | HTTP and domain behavior | Unverified | `08_ERROR_HANDLING_AND_FEEDBACK.md`; associated implementation + relevant real tests required |
| E04 | Feedback grammar and visual tokens | Unverified | `08_ERROR_HANDLING_AND_FEEDBACK.md`; associated implementation + relevant real tests required |
| E05 | Shared components and behavior | Unverified | `08_ERROR_HANDLING_AND_FEEDBACK.md`; associated implementation + relevant real tests required |
| E06 | Required verification | Unverified | `08_ERROR_HANDLING_AND_FEEDBACK.md`; associated implementation + relevant real tests required |
| L01 | Explicit asynchronous states | Unverified | `09_DATA_LIFECYCLE_AND_SESSION.md`; associated implementation + relevant real tests required |
| L02 | Query identity and refresh | Unverified | `09_DATA_LIFECYCLE_AND_SESSION.md`; associated implementation + relevant real tests required |
| L03 | Cross-tab and auth consistency | Unverified | `09_DATA_LIFECYCLE_AND_SESSION.md`; associated implementation + relevant real tests required |
| L04 | Routing and view state | Unverified | `09_DATA_LIFECYCLE_AND_SESSION.md`; associated implementation + relevant real tests required |
| L05 | Draft and dirty-state policy | Unverified | `09_DATA_LIFECYCLE_AND_SESSION.md`; associated implementation + relevant real tests required |
| L06 | Concurrent edits and ambiguous mutations | Unverified | `09_DATA_LIFECYCLE_AND_SESSION.md`; associated implementation + relevant real tests required |
| L07 | Verification and performance | Unverified | `09_DATA_LIFECYCLE_AND_SESSION.md`; associated implementation + relevant real tests required |
| C01 | Authored task content is a first-class surface | Unverified | `10_CONTENT_INTERACTION_AND_COPY.md`; associated implementation + relevant real tests required |
| C02 | Interaction grammar and keyboard | Unverified | `10_CONTENT_INTERACTION_AND_COPY.md`; associated implementation + relevant real tests required |
| C03 | Forms and controls | Unverified | `10_CONTENT_INTERACTION_AND_COPY.md`; associated implementation + relevant real tests required |
| C04 | Text, terminology, localization readiness | Unverified | `10_CONTENT_INTERACTION_AND_COPY.md`; associated implementation + relevant real tests required |
| C05 | Time, scoring and schedule presentation | Unverified | `10_CONTENT_INTERACTION_AND_COPY.md`; associated implementation + relevant real tests required |
| C06 | Acceptance | Unverified | `10_CONTENT_INTERACTION_AND_COPY.md`; associated implementation + relevant real tests required |
| O01 | Consequential action taxonomy | Unverified | `11_OPERATIONS_AND_EDGE_CASES.md`; associated implementation + relevant real tests required |
| O02 | Access and capability state matrix | Unverified | `11_OPERATIONS_AND_EDGE_CASES.md`; associated implementation + relevant real tests required |
| O03 | Files, uploads and downloads | Unverified | `11_OPERATIONS_AND_EDGE_CASES.md`; associated implementation + relevant real tests required |
| O04 | Runtime, A/D, Pentest and integration lifecycle | Unverified | `11_OPERATIONS_AND_EDGE_CASES.md`; associated implementation + relevant real tests required |
| O05 | Authentication and public edge cases | Unverified | `11_OPERATIONS_AND_EDGE_CASES.md`; associated implementation + relevant real tests required |
| O06 | Verification | Unverified | `11_OPERATIONS_AND_EDGE_CASES.md`; associated implementation + relevant real tests required |

## Historical screen fix register

The “after pending” entries below describe the initial v3 implementation stage, not the
present capture inventory. After-state captures now exist in the 288-PNG pack, with exact
file names in its per-role manifests. Capture completion is separate from requirement
acceptance; current failures/partial states are recorded in the latest recheck above.

| Baseline screen | State | Evidence |
|---|---|---|
| public/01-home | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| public/02-sign-in | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| public/03-register | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| public/04-reset-password | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| public/05-confirm-email-missing-token | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| public/06-not-found | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/01-boards | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/02-board | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/03-module-80-tasks | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/04-module-search | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/05-flag-detail | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/06-scoreboard | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/07-profile-industrial | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/08-profile-graphite | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/09-manual-review-pending | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/10-navigation | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| participant/11-flag-already-solved | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/01-board-catalog | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/02-studio | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/03-board-editor | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/04-module-editor | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/05-task-editor-visual | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/06-task-editor-source | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/07-task-write-only-answers | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/08-staff-access | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/09-review-queue | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/10-review-evidence | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/11-users | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/12-access-groups | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/13-integrations | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/14-templates | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/15-instances-current-error | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/16-plugins-unavailable | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/17-site-editor | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |
| organizer/18-template-editor | Unverified | Before: `artifacts/redesign-screen-pack-2026-12-08/`; after pending |

## Q journeys

| Journey | State | Real backend / injection evidence |
|---|---|---|
| Q01 — Regular student returns to last module | PASS (resume journey) | `quality-v3-resume.spec.ts`: Continue appears from a real participant read with canonical href, latest read wins, clears on revocation/deletion/account switch; another account never sees it |
| Q02 — 80 and 150 tasks, category jump/search | Partial | `quality-v3-workspace.spec.ts` real 80/150-task fixtures with 6 categories: grouped tile geometry measured (6 cols/84px tiles at 1440, first group ≤230px). Anchor-jump click and search interactions not exercised in-browser |
| Q03 — Open FLAG modal, close, Back/Forward, refresh | PASS (reference journey) | `quality-v3-workspace.spec.ts`: 20 cycles, focus/grid/scroll retained, Back/Forward and reload |
| Q04 — Open canonical task in new tab, accept | PASS (reference journey) | Native popup anchor; canonical standalone accepts through real backend; module tile refreshes |
| Q05 — Incorrect flag and accepted flag | PASS (reference journey) | Real incorrect verdict, then accepted +50, canonical `/me` score checked |
| Q06 — Server applied write but response lost | PASS (explicit fault injection) | Actual backend accepts; browser response deliberately aborted; same-submission retry awards only once |
| Q07 — Manual report and files | Partial | Real manual draft survives overlay Back→Cancel and Escape→Discard; standalone dirty draft protected by native `beforeunload` (Stay keeps draft; Leave traverses once). File submission not exercised by this journey |
| Q08 — Session expires during work | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q09 — Permission changes while task open | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q10 — Offline and reconnect with stale score | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q11 — Slow initial fetch and empty results | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q12 — Studio with 80/150 rows | Partial; geometry PASS | Real fixture: 150 tasks, 50 loaded page rows; 12 visible desktop rows, genuine mobile list. Publish/filter/failure browser assertions pending |
| Q13 — Edit task and save failure/conflict | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q14 — Two organizers reviewing same answer | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q15 — Publish/unpublish/delete/leave | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q16 — Scoreboard, hidden and team scopes | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q17 — Markdown stress content and attachments | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q18 — Invalid form, multiple errors across tabs | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q19 — 429, 5xx, 403, 404, malformed response | Partial | Real 429 with Retry-After honored by real form retry (`quality-v3-resume.spec.ts`); 429/5xx/403/404/malformed covered at client/unit level (`client.test.ts`, `errors.test.ts`). Browser journeys for 5xx/404/malformed surfaces not run |
| Q20 — Runtime/A-D/Pentest and plugin lifecycle | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q21 — Theme switch + refresh + initial load | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q22 — 320, 390, 768, 1024, 1440, 4K + 200% zoom | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q23 — Keyboard, screen reader smoke, IME | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q24 — Scheduled/ended board, timezone/DST | Unverified | Actual v3 journey not run yet; previous tests are baseline only |
| Q25 — Large fixture and repeated navigation | Unverified | Actual v3 journey not run yet; previous tests are baseline only |

## Measured v3 gates

- **PASS (isolated specimen only):** `quality-v3-primitives.spec.ts` in Chromium, Industrial and Graphite
  at 320/768/1440. Tested foreground/surface text pairs ≥4.5:1; rendered input boundary and focus role
  ≥3:1; keyboard menu/dialog Escape + focus return; no document overflow. 12 local screenshots under
  `artifacts/quality-v3/specimen/`. This is not a full WCAG certification or backend test.
- **PASS (real backend reference):** `quality-v3-workspace.spec.ts`, **21.0s** rerun with strengthened
  assertions: outside-backdrop click closes exactly one overlay; standalone dirty draft warns through the
  native `beforeunload` dialog on Back (Stay keeps draft+URL; Leave traverses once and Forward reopens).
  Real 80/150-task fixtures, 320–3840 widths, 1440 first category **219.5px**, **6 columns**, 84px tiles;
  20 cycles, new-tab verdicts, real accepted-response loss/retry. Earlier measured failures
  (category 262.5px; dialog capped at 448px) were corrected without weakening assertions; the dialog cap
  root cause was a teleported fragment that never inherited the parent's scoped CSS attribute.
- **PASS (real matrix browser):** `quality-v3-matrix.spec.ts`, **2.7s**; actual canonical accepted
  cells/score, own row, 231 authorized tasks paged 150/81, horizontal pinned rank, mobile ranking default
  with matrix opt-in, 1440/390/320 no document overflow. Local matrix screenshots and JSON measurements.
- **PASS (matrix service/HTTP, actual PostgreSQL):** main reran
  `go test ./internal/boards/... -run ScoreboardMatrix -count=1` with an isolated-schema DSN;
  service package 3.342s, HTTP package 2.444s. Independent privacy/protocol review APPROVED by
  `ses_daac8923bffeqvCrOkbmpSive3` (source review, no reviewer shell access).
- **PASS (fresh integrated checks):** frontend **109 files / 1089 tests**, typecheck clean; `go test ./...`
  and `go vet ./...` pass. This evidence is not owner visual approval.
- **APPROVED (resume/arrival storage review):** independent review confirmed account-bound keys,
  UUID-only payload, strict validation, revalidation gates and lifecycle clearing. Its account-attribution
  finding was integrated: a module read that resolves after a mid-flight account switch no longer writes
  the old account's hint under the new account's key (regression test added, boards suites green).
- **APPROVED (feedback boundary review):** unsafe-text suppression, Retry-After, malformed JSON,
  single-flight refresh and keyed-write replay verified. Its response-loss finding was integrated: a 2xx
  body dropped after the headers now surfaces as `NetworkError` (outcome unknown) instead of a raw
  `TypeError` that discarded the idempotency key — closing the duplicate-submit path; plus missing
  `--status-info-*` theme tokens added for the `info` tone (E04). Regression tests green.
- **PASS (live inventory authorization probe):** rebuilt backend binary: unfiltered admin inventory 200,
  module-only filter 422 field=moduleUuid, board-scoped 200. Not a substitute for the full error-journey set.
- **PASS (real sparse matrix stress):** isolated fixture created via real API, **100 then 500 subjects ×150
  tasks**; 50-row/150-column pages, **7,500 rendered cells**, actual vertical task-header pin verified.
  At 100 subjects: **37,969 response bytes / 5.25ms request / 1,073ms navigation-to-cells**; at 500:
  **38,012 bytes / 7.27ms / 1,272ms**. Local machine, single run, not percentile/SLA evidence.
  Two actual accepted cells; remaining subjects genuinely unsolved. A fully solved dense payload was
  not measured. `artifacts/quality-v3/matrix/stress-measurements.json`, browser test **17.7s** total.
- **PASS (real-backend resume journey):** `quality-v3-resume.spec.ts`, chromium, **5.1s**: Continue link
  appears only from a real participant read with the canonical module href; latest read wins; the hint
  clears on sign-out/account switch, organizer participant removal and module deletion; a different
  account never reads or displays another account's hint. Backend re-verified via API:
  join → 200 ACTIVE → removal → 403 → rejoin → 200 ACTIVE.
- **PASS (fresh checks after review integration):** frontend **109 files / 1092 tests**, typecheck clean;
  `go test ./...` 50 packages ok, `go vet ./...` clean. This evidence is not owner visual approval.
- **PASS (pre-v3 geometry suite repaired and accepted):** full `desktop-workspaces.spec.ts` (both
  projects) **22 passed / 22 skipped** (per-project guards only), zero failures, re-run twice by the
  implementation worker and once more by main with a fresh participant account. Dialog-based authoring
  assertions were rewritten to the v3 full-page editors (`/admin/boards/:uuid/settings`,
  `.../modules/new`, `.../modules/:uuid/tasks/new`) with equal rigor; join entry fixed to
  "Join this board"; Studio rail, threshold and zoom tests re-measured against live geometry.
- **FIXED (worker-found real defect, verified by main):** the modal-first phone task sheet rendered half
  off-screen — Tailwind v4 emits `-translate-x/y-1/2` as the independent `translate` property, which the
  `@media (max-width: 639px)` `transform: none` in `TaskDialog.vue` did not reset. One-line
  `translate: none` fix; sheet now measures 375×812 at (0,0); TaskDialog unit tests 8/8, typecheck clean.
  Reported without action (no user-facing break, owner decision): the `/admin` hub page is unreachable
  (redirect to `/admin/boards`, no nav entry), `/admin/templates` uses a search form instead of a
  `Refresh` button, and the instance binding endpoint answers `200 {"items":[]}` where the old test
  expected 404.
- **PASS (rich-text authoring suite repaired and accepted):** `rich-text-editor.spec.ts` rewritten from
  the removed dialog authoring to the v3 full-page editors (Board Studio settings, module/task create and
  edit pages) with equal rigor — exact Markdown bytes on reopen, exactly one write per save (zero on
  invalid save), create proven by route + single POST + re-read bytes, editor lazy chunk, paste
  sanitization and participant read-only rendering. Full file **2 passed** (chromium + phone), re-run by
  main with a fresh participant account.
- **PASS (after-state screenshot pack):** `artifacts/quality-v3-screen-after-2026-12-08/` plus the local
  ZIP `actfb-after-screens-phones-13-16-32-2026-12-08.zip` — 288 verified PNGs at DPR 1: phone-320 ×57,
  phone-390 ×55, laptop-13/16 and 32″ QHD/4K ×44 each, with real fixtures (real accepted FLAG +50, real
  PENDING_REVIEW manual submission, working runtime inventory, labelled plugin 404). Main packaging
  pass: every PNG PIL-verified (integrity, exact preset dimensions, non-blank), 0 overflow, 0 capture
  exceptions, 0 runtime errors, secret scan clean, `screenshots-sha256.txt`, `source-sha256.txt`,
  `verified-index.json`, 12 contact sheets, ZIP integrity-tested with 288 PNGs inside. Capture only —
  not visual approval.
- Remaining full lifecycle/error journeys, dense solved-cell stress, screen-reader/IME/zoom, secondary
  surfaces and final visual approval are unverified.

## Known baseline gaps and remaining decisions

- Unfiltered runtime admin inventory: **fixed and verified**. Root cause was a board/module-scoped
  permission called with an empty scope for the global list (typed `ErrInvalidScope` collapsed to 500).
  The unfiltered branch now gates on an existing global admin permission checked live in PostgreSQL;
  the scoped catalog was not widened. Independent security review APPROVED; fresh real-DB regression
  suites pass; live probe: unfiltered 200, module-only filter 422, board-scoped 200. Remaining
  pre-existing gaps (documented, untouched): nonexistent board/module filter still 500; Swagger
  `scope`/`ownerType`/`ownerUuid`/`status` filters unimplemented.
- Disabled plugin routes currently return 404; no capability signal distinguishes that from missing routing. Do not mask as successful empty data.
- Additive board matrix endpoint implemented (existing ranking remains compatible): bounded rows/columns, canonical board score/place, participant-visible columns, sparse frozen accepted awards. Staff/unjoined preview gets no task metadata. Full canonical history and module ranking remain unavailable because external sources do not provide reconstructible events/module attribution. See `docs/quality-pass-v3/SCOREBOARD_CONTRACT.md`.
- Real VM/cluster/addon/file infrastructure is conditional on supported disposable fixtures, not presumed available.
- Legacy browser assertions describe split/dialog-only layouts; replace with equally strong modal/new-tab/mobile-list assertions, never blanket skip.
- Full screen-reader/mobile-keyboard/performance/long-session gates are unverified until explicitly exercised.


## Agent pack addendum — 2026-12-17

Branch `feat/agent-pack-s0-s8` (base `6490f14`) implements the owner's agent-pack specification
(S0–S8) additively on top of this v3 pass. The v3 UI work above is untouched: modal-first task
opening, compact module grid, Studio layout, themes, session coordination and accessibility gates
all remain, with frontend unit suites at 118 files / 1179 tests passing and Playwright journeys at
49 passed / 90 backend-skipped.

New agent-pack surfaces (Library, project workspace, import dialog, Pentest stage panel, personal
A+D panel) follow the same v3 conventions: semantic tokens, dense labeled tables, one primary
action per context, IBM Plex Sans/Mono pairing, no decorative metrics, WCAG 2.2 AA targets
(focus-visible rings, aria labels, keyboard-operable list views; the Vue Flow canvas is not part
of this pass). The full honest status — implemented vs partial vs unverified, with the exact
commands and live cluster evidence — is recorded in `docs/implementation-plan.md`
("Agent pack S0–S8 implementation status").

Test passes are not owner visual approval. No acceptance gate of this report is closed by the
agent-pack work.
