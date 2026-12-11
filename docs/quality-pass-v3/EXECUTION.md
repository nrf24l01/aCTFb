# Visual Quality & Ergonomics v3 Implementation Plan

> **For agentic workers:** execute bounded native subagent tasks with tests; no nested workers.

**Goal:** apply the supplied mandatory v3 correction pack to the real application, not mockups.

**Architecture:** keep Vue/Bun/shadcn, the existing client, session, safe Markdown and server contracts.
Module URL `?task=<uuid>` opens a route-driven accessible overlay without changing the grid.
The existing canonical `/boards/:b/modules/:m/tasks/:t` URL becomes standalone and shares the same reader/composer.
Any scoreboard extension is additive and server-authorized; no client-manufactured cells/history.

**Tech stack:** Vue 3, TypeScript, Bun, Tailwind 4, Reka/shadcn-vue; Go/PostgreSQL.
**Spec:** all numbered files in this directory, supplied in `actfb-quality-pass-v3.zip`.
**Base:** `0ce4a05`, the committed previous implementation; archives/artifacts remain untracked and local.

## Global constraints

- Latest modal-first owner direction supersedes the earlier split default only; nonvisual rules stay intact.
- No production edits/deploy/push. No screenshot/archive/temporary-file commits.
- No new component/query/notification library without demonstrated need. Preserve Industrial and Graphite.
- Real DTOs, scoped RBAC, write-only answers, idempotency, credentials and provider isolation remain authoritative.
- Abort/stale work is silent; unsafe replay and fabricated successful feedback are forbidden.
- Feedback/data safety is P0, not deferred polish. Do not equate unit tests or no overflow with visual approval.

## Review focus

1. Back/Forward/direct entry and new-tab must not discard grid/filter/scroll or create duplicate composers.
2. Auth/account/scope change must clear private state and ignore late reads; never broadcast answers/tokens.
3. Lost write responses cannot be blindly replayed; preserve the current server idempotency mechanism.
4. Mobile Studio must be a genuine list, not a cropped or horizontally scrolling desktop table.
5. Unknown error envelopes/unsafe messages must have safe useful feedback without breaking known field validation.

## Shared ownership/contracts

- Main owns shell/ParticipantHeader, global semantic CSS and primitives, specimen, documentation,
  scoreboard contract decisions, integration E2E and acceptance. Workers do not touch these.
- MODAL owns module/task pages, TaskCard/progress/composers, useModuleTasks, modal helpers and router:
  use module `?task=` for overlay, canonical task URL for standalone; no session/client changes.
  Task reader receives optional explicit `taskUuid` prop to serve modal and standalone;
  no duplicated business logic. Complex MANUAL/INSTANCE/native formats may link standalone.
- FEEDBACK owns shared API error/client modules and shared ErrorAlert/FormField/EmptyState feedback helpers.
  Preserve existing exported classes/helpers and request signatures; extend compatibly.
  No notification side effects in the HTTP interceptor and no global rejection toast.
- STUDIO owns AdminBoardPage/AdminModuleSection and new Studio presentation helpers:
  route state/capabilities preserved, no task/board/module editor form rewrites in this task.
- Read-only scoreboard audit reports current SQL/ranking/visibility/DTO gaps before a backend change is dispatched.

## Tasks and acceptance

### 2026-12-10 recheck (main-owned, no further subagents)

- [x] Re-read the twelve corrective specifications and compare current source/tests; fresh
  baseline Go tests/vet and frontend tests/build.
- [x] Reproduce and fix principal-boundary module/task leaks, open-task freshness, submitted-revision
  dirty baselines, tablet navigation, editor sizing, ordered-list numbering, incomplete-review
  feedback and validation input retention; observed red→green regressions.
- [x] Fresh verification: 110 files/1105 frontend tests, production build, 3 isolated Chromium
  checks, 2 real-backend resume/workspace journeys; supplemental evidence stays local.
- [ ] Resolve remaining confirmed gaps and unverified gates listed in
  [UI_RECHECK_2026-12-10.md](UI_RECHECK_2026-12-10.md).
- [ ] Owner visual approval, assistive-technology/mobile-keyboard and full lifecycle acceptance.

The earlier implementation checklist below is historical; the linked recheck is the latest
assessment. Existing screenshot capture does not turn its unchecked acceptance items into passes.

### P0.0 baseline / main
- [x] Read all 12 v3 specs and preserve user archive locally.
- [x] Fresh baseline frontend 87 files / 772 tests, typecheck/build, Go tests/vet; checkpoint commit `0ce4a05`.
- [ ] Update presentation precedence and record existing API/session/error/draft capabilities and gaps.

### P0.1 feedback boundary / FEEDBACK
- [ ] Test malformed/unknown errors, fields, Retry-After seconds/date, cancellation, timeout, unsafe copy,
  single-flight refresh and no automatic unsafe write replay; retain existing tests.
- [ ] Implement compatible normalization and local accessible feedback, field association and cancellation silence.
- [ ] Focused tests/typecheck; independent protocol/session review before acceptance.

### P0.2 module/modal / MODAL
- [ ] Tests first for URL overlay vs standalone, stable grid, direct-entry safe close, Back/Forward,
  focus restore, dirty manual close, no persisted answers and cross-tab scoped invalidation.
- [ ] Compact header/categories/tiles and centered 680–800px dialog; full-screen phone dialog.
  Share real reader/forms, explicit native Open in new tab anchor, server verdict/progress and idempotency.
- [ ] Scoped checks then main-owned real-backend journey at 320/390/768/1024/1440/4K,
  20 cycles/new tab, actual filter/category/scroll and measured geometry.

### P0.3 dense Studio / STUDIO
- [ ] Tests first: title link + single menu, publish/unpublish server call, search/filter, module scope,
  proper mobile list and conditional access; preserve form and RBAC tests.
- [ ] Compact 44–52px normal desktop rows / 64–80px mobile rows, wrapping long titles naturally,
  no duplicate sidebar navigation and no fake bulk actions.
- [ ] Scoped checks then main real 80/150-task density/publish/menu/focus measurements.

### P0.1 shell/primitives/specimen / main (parallel with feature implementation)
- [ ] Neutral semantic control surfaces, readable type/points, required outline/focus contrast,
  no-wide-hamburger participant shell, real board/module switchers and account menu.
- [ ] Contextual Studio shell only one active destination, no duplicate page navigation.
- [ ] Test-only production-component specimen, both themes, keyboard and rendered contrast evidence.

### P1 scoreboard and participant entry / next dependency slice
- [ ] Audit existing scoring/membership/visibility/teams/history, approve an additive bounded matrix contract.
- [ ] Implement server DTO/query/API/tests then matrix UI; history only if reconstructible from actual events.
- [ ] Catalog/resume and board entry corrections using validated account-scoped nonsecret identifiers.

### P2 secondary surfaces / after reference gates
- [ ] Editors/reviews/admin/public fixes and E/L/C/O requirements; precise runtime inventory auth fix with review.
- [ ] Real fixtures for supported files/providers/addons; explicit blocked/unverified for unavailable environments.

### Integration / main + independent reviewer
- [ ] Fresh full frontend and Go checks after integration, relevant database tests, scoped independent review.
- [ ] Before/after native-size evidence, every fix ID + Q01–25 status in `REDESIGN_V3_REPORT.md`.
- [x] Deliver local screenshot/report ZIP, not committed. **Done:** after-state pack
  `artifacts/quality-v3-screen-after-2026-12-08/` — 288 PNGs (phone-320 ×57, phone-390 ×55,
  laptop-13/16 + 32″ QHD/4K ×44 each), all PIL-verified by main (integrity, exact preset dimensions,
  non-blank), 0 overflow / 0 capture exceptions / 0 runtime errors, secret scan clean,
  `screenshots-sha256.txt` + `source-sha256.txt` + `verified-index.json` + 12 contact sheets, local ZIP
  `actfb-after-screens-phones-13-16-32-2026-12-08.zip` integrity-tested (288 PNGs). Nothing committed;
  claims stay within evidence.

## Execution ledger

| Outcome | Owner/session | Dependency | State |
|---|---|---|---|
| Feedback boundary | `ses_dab0fcc76ffecZo830CXX959Er` | existing shared API | Implemented; 106 files/1052 tests + typecheck/build at its clean point; protocol/session review `ses_da875089dffelHRrsFfiY24Hpw` active |
| Module/modal vertical slice | `ses_dab0f6242ffeIVCefqFkYE4GjE` | frozen route contract above | Implemented; fix pass 4 (single close path, real traversal replay) re-review APPROVED; browser Back/Forward/native beforeunload journey PASS |
| Dense Studio | `ses_dab0f0903ffeqRKmDYsJH7bgue` | existing capability/API contracts | Implemented; 66 scoped tests reported, real density/menu integration pending |
| Shell/primitives/specimen | Main | existing theme/route contracts | In progress |
| Scoreboard discovery | `ses_dab0ebe03ffeADywDBQZvokNzP` (read-only) | canonical Swagger/backend | Completed; board matrix feasible, canonical history/module ranking not reconstructible |
| Scoreboard matrix backend | `ses_dab09c21cffeGuxExBwfuFTLil` | approved bounded board matrix contract | Implemented; independent privacy review APPROVED (`ses_daac8923bffeqvCrOkbmpSive3`); main fresh real-DB matrix service/HTTP tests pass |
| Scoreboard matrix frontend | `ses_daac8cd6fffeZJpS7d2hXOGENh` | matrix backend + frozen JSON contract | Implemented; independent re-review APPROVED; post-fix keyboard/mobile/column-page browser PASS 8.8s; post-fix sparse stress PASS 31.5s |
| Runtime inventory authorization | `ses_daaaf8ab6ffelZhmfIHUryxgwX`; diagnosis `ses_daab3888fffeDGzQpHuunBuC6y` | known global inventory 500 + existing scoped RBAC | Implemented; independent security review APPROVED (`ses_daaa91388ffeG1Bjq53AnwIiu3`); main fresh real-DB tests + live probe PASS (unfiltered 200, module-only 422, scoped 200) |
| Participant arrival / resume | `ses_daaa52063ffeoI849texXQvegZ` | U02/U03, authorized module reads + nonsecret account-scoped history | Implemented; 109 files/1089 tests + typecheck/build; storage/lifecycle review `ses_da8752971ffeHVywgdbI8eSPmH` active; real-browser journey pending |
| Reference integration | Main + independent reviewer | completed implementations | Waiting |

This is the single task ledger; the root report tracks requirement evidence, not duplicate tasks.

## Initial integration evidence

- Shared semantic field/neutral-control tests and account/board-switcher tests pass (11 targeted tests).
  Existing dependency versions retained; official shadcn DropdownMenu added through the configured registry.
  CLI's unwanted remote font insertion was removed; self-hosted IBM Plex remains the font source.
- New isolated production-component specimen and Chromium gate pass for both themes at 320/768/1440:
  normal text ≥4.5:1 for tested semantic pairs, actual field border and focus role ≥3:1;
  menu/dialog keyboard escape/return and no document overflow. Evidence is primitive-only, not backend proof.
- First real v3 backend journey intentionally fails the hard 1440 module gate:
  first category y=262.5px (target ≤230). The gate is not weakened. Modal worker is correcting spacing
  and capped-grid track sizing before the same test is rerun.
- Dirty manual browser Back/direct-close history gaps were identified in the initial modal handoff;
  the same worker is fixing them with real-router regression tests before independent review.

### Reference rerun (current evidence)

### Integrated evidence (latest)
+
+- Runtime inventory authorization: independent security review APPROVED. Main fresh real-DB service/HTTP
+  regression suites pass and the live fixed binary confirms: unfiltered global admin inventory **200**
+  (previously 500), `moduleUuid` without `boardUuid` **422 field=moduleUuid**, board-scoped **200**.
+  The scoped `module.instances.admin` catalog was not widened; denial is a live-DB decision, not JWT claims.
+- Real workspace journey rerun **PASS 21.0s** after strengthening: outside-backdrop click closes exactly
+  one overlay (URL back on module), standalone dirty draft shows the native `beforeunload` warning on
+  Back (Stay keeps the draft and URL; Leave traverses exactly once, Forward reopens the task page).
+- Fresh full frontend integration: **109 files / 1089 tests**, typecheck clean.
+- Resume/arrival implemented per the reviewed design above; independent storage/lifecycle review active.

- Category spacing and grid corrected: first category 219.5px, six 225.3px columns, 84px cards at 1440×900.
- Teleported DialogContent lacked the parent's scoped attribute, leaving the shared 448px cap active.
  A unique unscoped, higher-specificity dialog box rule corrects the root cause without shared primitive edits.
- `quality-v3-workspace.spec.ts` PASS 32.9s: 20 stable cycles, actual new-tab accepted solve, exact
  lost-response idempotent retry, dirty manual Back/Cancel and Escape/Discard, 44px/12-visible desktop
  Studio and 69px mobile list rows. Geometry/evidence JSON is local, not committed.
- `quality-v3-matrix.spec.ts` PASS 2.7s: canonical cells/score, own row, 150/81 column pages, desktop and
  390/320 opt-in matrix with pinned rank and no document overflow. Vertical sticky/stress remains unverified.
- Fresh main frontend 105 files/1008 tests + typecheck and Go tests/vet pass.
- Independent matrix frontend review requires fixes: contiguous category header runs and explicit,
  keyboard-accessible current-page sorting with canonical board places preserved. Same worker owns fixes.
  Both are now fixed and independently re-reviewed APPROVED. Main's post-fix browser run verifies actual
  Enter/Space sort cycle and canonical metadata; fresh stress compares every category colspan against
  actual returned task order (including noncontiguous repeated categories).
- Real disposable 100/500-subject ×150-task matrix stress PASS (17.7s setup + checks): each response/page
  remains bounded to 50 rows/150 columns (7,500 rendered cells), actual vertical sticky task header verified.
  Two accepted cells are real; remaining subjects genuinely have no accepted submissions. Payload and
  browser timing measurements are local `artifacts/quality-v3/matrix/stress-measurements.json`.

### Participant arrival / resume implementation steps

- [x] Add failing tests for actual joined boards grouped first, stable within-group order, no blank
  membership section, and Leave hidden in a keyboard-operated contextual menu with real confirmation.
- [x] Implement `BoardsPage.vue` groups using existing `BoardListItem.joined`; 1200px catalog cap.
  `BoardPage.vue` moves Leave to official DropdownMenu, retains real service call and local failure.
- [x] Bounded nonsecret per-account last-module store (`recentModules.ts`): strict UUID validation,
  version/cap 20, corruption/disabled-storage safe, records only successful participant reads
  (joined, not preview, active module); never flags/answers/task query/tokens. `AppShell` clears a
  confirmed prior account on explicit sign-out or identity switch only.
- [x] `useContinueModule.ts` revalidates the stored board/module through real participant endpoints
  before showing any link; clears on definite 401/403/404/revoked/closed/foreign targets; network
  errors hide the target but keep the hint; canonical module path, no `?task`, no auto-open.
- [x] Pre-v3 geometry suite repaired and **accepted** (main): full `desktop-workspaces.spec.ts`, both
  projects, **22 passed / 22 skipped** (per-project guards), zero failures; worker re-ran it twice green
  before handoff. Dialog-based authoring assertions rewritten to the v3 full-page editors with equal
  rigor; join entry fixed to "Join this board" (also in `rich-text-editor.spec.ts`).
- [x] Worker-found real defect **fixed and verified**: modal-first phone task sheet was shifted half
  off-screen (Tailwind v4 `translate` property not reset by `transform: none` at ≤639px).
  `TaskDialog.vue` one-line `translate: none`; sheet measures 375×812 at (0,0); TaskDialog units 8/8,
  typecheck clean. Reported, not acted on (owner decision): unreachable `/admin` hub, templates search
  replaces `Refresh`, instance binding returns `200 {"items":[]}`.
- [x] `rich-text-editor.spec.ts` repaired and **accepted**: rewritten to the v3 page-based authoring
  surfaces (Board Studio `?section=settings` → `/admin/boards/:uuid/settings`, module/task create+edit
  pages, per-tab form fields, `Cancel` link + real "Discard changes" confirm). Same rigor preserved:
  exact stored Markdown bytes on reopen, exactly one POST/PATCH per save (0 on invalid save with alert +
  `aria-invalid`), create proven by single write + destination route + re-read bytes, lazy
  `MarkdownEditor.vue` chunk asserted, styled-paste sanitization and participant read-only rendering
  intact. Full-file run **2 passed** (chromium + phone), re-run by main with a fresh participant.
- [x] Tests: corrupt/foreign storage, disabled storage, logout/switch, revoked/deleted/closed modules,
  delayed account-A reads after account-B, successful resume paths. 109 files / 1092 tests, typecheck.
- [x] Storage/lifecycle independent review **APPROVED** (`ses_da8752971ffeHVywgdbI8eSPmH`, code-level,
  shell-denied): account-bound keys, UUID-only payload, strict validation, revalidation gates,
  generation guards and single watcher confirmed; three non-blocking observations.
- [x] Integrated review observation 1: the resume recording now captures the account at request start
  and drops the hint when the session identity changed mid-flight (previously an in-flight read that
  resolved after an account switch could write the old account's board/module under the new account's
  key). Regression test proves the cross-account write is gone; boards suites green.
- [x] Main real-backend resume journey **PASS** (`frontend/e2e/quality-v3-resume.spec.ts`, chromium,
  5.1s, disposable real backend): a successful participant read surfaces `Continue working · <module>`
  on the boards page with the canonical module href; the latest read supersedes the previous target;
  sign-out/account-switch clears the prior account's store and a different account never reads it;
  organizer participant removal clears the hint; module deletion clears it. Backend rate-limit
  cooldowns are honored by retrying the real sign-in form. API re-verified: join → 200 ACTIVE read →
  removal → 403 → rejoin → 200 ACTIVE.

### Feedback boundary review and integration

- [x] Feedback protocol/session review **APPROVED** (`ses_da875089dffelHRrsFfiY24Hpw`, code-level,
  shell-denied): unsafe-text suppression, Retry-After parsing, malformed JSON, single-flight refresh
  semantics, keyed-write replay and requiresUserAction 401 all verified; five non-blocking observations.
- [x] Integrated observation 2 (L06 correctness): 2xx body reads (`response.text()`) in `client.ts` are
  now guarded by the same transport wrapper, so a connection drop after the headers surfaces as
  `NetworkError` with unknown outcome instead of a raw `TypeError` that discarded the idempotency key
  and risked a duplicate submit on retry. Refresh-body drops are transient (no forced sign-out).
  Two regression tests added; `client.test.ts` 25/25.
- [x] Integrated observation 1 (E04): `--status-info-*` ink/surface/border tokens added to both themes
  (reusing each theme's contrast-verified active-role values) and registered as Tailwind utilities, so
  `InlineAlert tone="info"` no longer resolves to undefined variables. Remaining observations (3–5)
  are latent/pre-existing and documented, not blocking.
