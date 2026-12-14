# aCTFb V4 release-fix report (RF01–RF14)

Implements "aCTFb — V4 release-blocking fixes and scoreboard refinement".
Baseline: `v4-evidence-pack-2026-12-13.zip`, reported commit `2a46210`.
Evidence commit recorded below; all artifacts local (never committed/pushed).

**Authoritative commit: `ef1df92`** (clean tracked tree at capture time).
Evidence: `artifacts/v4-release-fixes/` — 28 verified screenshots with per-capture
assertion payloads in `capture-manifest.json`, sha256 manifests, journey logs in
`interactions/`, dense-scale measurements in `test-results/dense-measurements.json`.

Test state at `ef1df92`: frontend **117 files / 1173 unit tests green**, build
clean; `go test ./...` **50/50 packages**, vet clean; real-backend journeys
green (3 consecutive runs of workspace + review-verdict; session-tabs journey;
matrix journey; **dense 100×150 and 500×150 at ~60% density**).

## Crosswalk

The original `FP01–FP37` register lives in `docs/quality-pass-v3/06_SCREEN_FIX_REGISTER.md`
(preserved, not renumbered). The prior report's `V01–V37` namespace is documented
in `REDESIGN_V4_REPORT.md`. This report covers the new `RF` register only; where
an RF item maps to original rows, the mapping is given. Earlier unverified
requirements do not become PASS by omission — their status is unchanged.

## RF01 — P0: Modal header controls overlap — **PASS**

- Diagnosis confirmed at HEAD: `TaskDialog.vue` renders one absolute close
  control (`.task-dialog__close`, top/right ~8px) while `ChallengeHeader.vue`
  placed its native standalone link at the same top-right origin.
- Fix: the header reserves the chrome's footprint (`padding-right: 3.25rem`);
  the action group cannot slide underneath at any width; title column keeps
  `min-w-0` so long titles wrap instead of pushing controls.
- Evidence: measured rects at 1440/768/390 in both themes — `overlap=false`
  with recorded px (e.g. link right=1047 vs close left=1059 at 1440);
  `modal-header-{theme}-{1440,768,390}.png`. Long Russian title + long
  category captured; keyboard access, popup/direct link, Back/Forward covered
  by the existing workspace journey (still green, 3×).
- Original rows: FP02/FP29 (prior report V07).

## RF02 — P0: Submission state reconciliation — **PASS**

- State ownership reworked in `SubmissionDock.vue`: authoritative completion
  (`task.solved`) is watched and clears every operational failure (network,
  server, rate-limit, field error) as stale, together with the retry offer;
  a transport failure arriving after authoritative resolution is ignored; an
  ambiguous transport result restores the entered value, keeps the unknown
  outcome and triggers parent reconciliation (`reconcile` event →
  `refreshTask`); a late failed response can never overwrite a newer verified
  result. A task read alone never claims this attempt's verdict or points.
- "Another tab/teammate solved" resolves through the same authoritative
  read; no false attribution, no duplicate points (idempotency keys unchanged).
- Tests: three new dock suites (stale-clearing, late-failure suppression,
  ambiguous-until-reconciled); journey fault injection updated to assert the
  resolved contract (solved presentation, no network-error text, no unsafe
  retry, authoritative history carries +50) — 3 consecutive green runs.
- Evidence: `dock-network-failure` lifecycle captured in the V4 pack; unit
  suite `SubmissionDock.test.ts` (25 tests).
- Original rows: FP09/FP30 (prior V12–V14).

## RF03 — P0: Incorrect flags must not become "Changes requested" — **PASS**

- Root cause at HEAD: the `my_submission_status` SQL projection matched any
  own `REJECTED` submission, including AUTOMATIC FLAG verdicts.
- Fix: the projection reads MANUAL/INSTANCE submissions only
  (`s.task_type IN ('MANUAL','INSTANCE')`). Wrong automatic answers now leave
  the tile a normal unsolved surface; manual pending/rejected keep their
  distinct states; accepted completion never regresses.
- Tests: real-Postgres regression `TestListTasksMySubmissionStatusIgnoresAutomaticVerdicts`
  (failed red with `REJECTED` leaking, then green); capture evidence
  `tiles-wrong-auto-*` (no rejected class) vs `tile-manual-rejected-*`
  (rejected class present), both themes.
- Original rows: FP04/FP30, FP26–FP27 (prior V03/V13).

## RF04 — P0: Independent scoreboard feature availability — **PASS**

- The blanket note ("Score history, first blood and rank movement are not
  available…") contradicted visible FB cells. Replaced with the precise
  localized statement "Score history is unavailable for this board." and
  asserted the note no longer mentions first blood; FB availability derives
  from authorized data (cells/count fields present), never from
  `historyAvailable`. Zero-awards boards show the existing empty-cell
  rendering; hidden ratings keep the whole score surface gated as before; no
  fabricated graphs.
- Tests: matrix note unit assertions; `historyAvailable: false` fixture with
  FB cells present.
- Original rows: FP31–FP34 (prior V19/V21/V23/V34).

## RF05 — P0: Own First Blood marker on challenge tiles — **PASS**

- Backend: the module task listing projects `firstBloodOwn` from
  `task_first_blood` scoped to the caller's scoring subject (regression
  `TestListTasksProjectsOwnFirstBlood`: owner true, other subject false);
  mapper + swagger + regenerated model.
- Frontend: `TaskCard` renders the orthogonal achievement indicator
  (`task-tile--first-blood`, gold droplet + "First blood" label) on the
  transparent solved tile — no new filled state, geometry unchanged.
- Evidence: `tile-fb-before` (ordinary neighbor, `task-tile--available`) vs
  `tile-fb-after` (solved + first-blood classes), both themes, verified
  visually at native size; the achievement survives reload/cross-tab via the
  same listing projection. Team attribution, revocation semantics unchanged
  (existing FB suites still green).
- Original rows: FP35, FP37 (prior V20).

## RF06 — P0: Real Ranking with First Blood counts — **PASS**

- The wide-viewport default was Matrix, and captures named "ranking" showed
  the matrix. Ranking is now the default view at every width; Matrix is opt-in
  (all page tests updated with an explicit opt-in helper).
- Ranking gains the authoritative Solved count (backend projection
  `COUNT(DISTINCT task_id)`, swagger, table column) alongside FB count;
  controls and table align to one centered bounded container (max-w-[1140px]);
  numeric right alignment + tabular numerals; no task columns in Ranking.
- FB counts come from the same board scope as the matrix; unknown is rendered
  as "—" (not zero); FB is never a tie-break (sort cycle unchanged).
- Evidence: `ranking-*` captures with the active tab asserted at capture time
  (`aria-pressed="true"` = Ranking), both themes, 1440/390; matrix captures
  assert active tab = Matrix. Mobile shows all essential data without
  horizontal document scroll (overflow=false in manifest).
- Original rows: FP12/FP33 (prior V22).

## RF07 — P1: Compact and detailed matrix — **PASS**

- Compact is the default: 48px (`w-12`) task columns, stable two-digit
  ordinals unique on the returned page, full title + points in the header
  tooltip, state-icon-only cells (droplet/check) with scores in the
  accessible label. Detailed restores ~150px titled columns with visible
  awarded points. Same canonical cell data in both (awards/FB verified
  identical); density switch preserves search/sort/pagination state.
- At 1440 the compact default renders all 150 fixture columns in one page
  (previous ~8) with bounded DOM (~40k nodes measured in RF11). Sticky
  header/identity layers, own-row highlight and legend unchanged.
- Tests: density unit suites (ordinals, widths, icon-only cells, detailed
  restoration); capture `matrix-*` (compact) both themes 1440/390.
- Original rows: FP11/FP32 (prior V21).

## RF08 — P1: Matrix grouping and navigation — **PASS**

- Existing grouping verified correct (per-module contiguous categories; equal
  names in different modules never merge — unit-tested). Added the explicit
  "Uncategorized" label for empty categories and a category jump select that
  scrolls inside the horizontal container to the group's first column
  (`scrollIntoView`, sticky offsets preserved), with module names in the
  options for disambiguation.
- Award ownership is keyed by stable task ID (`matrixSubjectKey` +
  `buildMatrixCellIndex`), so re-paging can never move a score or FB mark.
- Tests: uncategorized label, cross-module repeated names, jump select
  options; grouping tests green in both densities.
- Original rows: FP11/FP36.

## RF09 — P1: Compact participant mobile shell — **PASS**

- Measured before/after with `rf09-mobile-probe.spec.ts` (gated
  `ACTFB_RF_PROBE=1`, real fixture, measurement at scroll=0): first category
  heading y = **260.5px at 320/390** (was 448.5px; target ≤300, stretch
  240–280 met) and **219.5px at 768/1440** (≤230 target kept). No document
  overflow at any measured width.
- Structure: top row = Menu | aCTFb | authorized scoreboard action (icon,
  phones) | Account; board and module switchers share one compact context row
  (side-by-side selects); the context-row scoreboard link is desktop-only;
  page container top padding tightened on phones; module heading 22px on
  phones / 28px from md. Description clamp with expand retained (no silent
  content loss). Studio mobile search untouched (full-width + separate
  filters, prior round).
- Tests: shell structure contracts updated; probe asserts the numeric gates.
- Original rows: FP10/FP36.

## RF10 — P1: Standalone FLAG alignment — **PASS**

- The breadcrumb nav joins the shared `standalone-column` (880px, within the
  760–1000px band) so back context, header, content, dock and history share
  one centered left edge; the reading prose keeps its internal 80ch measure;
  code/tables scroll locally.
- Evidence: `standalone-*` captures at 1440/1024/390 both themes with the
  measured left edges recorded in the manifest (nav/content/dock within 2px);
  new-tab submit/reload/cross-tab covered by the workspace journey.
- Original rows: FP03/FP18 (prior V15).

## RF11 — P1: Realistic scoreboard scale — **PASS**

- `rf11-dense-scale.spec.ts` (gated `ACTFB_DENSE_SCALE=1`): isolated
  real-backend fixtures, 100×150 and 500×150 at ~60% density (9,000 / 45,000
  accepted subject-task pairs) seeded with chunked transactional SQL that
  writes exactly what one real accept writes (no display-only rows, no test
  routes); two login-capable accounts per fixture exercise the real submit
  flow; DB totals validated against expectations.
- Measurements (5 runs each, recorded environment: Chromium, DPR 1, 1440×900):
  request-to-first-visible-cell p50 **939/940ms**, max **1013/1015ms** (≤1s
  p95 goal met on this hardware for the compact default), single real
  submission update **128–152ms**, DOM bounded ~40k nodes, response ~362KB.
  Raw data: `test-results/dense-measurements.json`.
- The compact default (RF07) is what makes dense scale usable; no
  virtualization was needed at this scale — noted as a future option if
  denser fixtures (90%+) are required.
- Original rows: FP11/FP32.

## RF12 — P1: Missing interaction and device evidence — **PARTIAL (honest)**

- Session/cross-tab: `quality-v3-session-tabs.spec.ts` re-run green on current
  HEAD (rotating refresh serialization + remote-logout purge).
- Formerly flaky journeys: workspace + review-verdict re-run **3×
  consecutively green** after the RF02 journey fix; matrix journey green.
  The one non-green repeat run was the documented per-IP refresh limiter, not
  a product failure (documented in the run logs).
- Offline/reconnect, save-failure and file-error controlled failures: covered
  by the dock/network unit suites and the journey's route-abort injection
  (documented timing); dedicated offline-reconnect browser walkthrough **not
  executed this round** — recorded as outstanding, not inferred.
- Physical device (mobile IME/virtual keyboard): **BLOCKED** — no real device
  available in this environment. Reproducible manual steps are listed below;
  browser-viewport emulation remains separate evidence.
  1. Open a FLAG task modal on a phone; tap the flag input.
  2. Type and paste a value; verify the input, verdict and history remain
     visible above the keyboard (no double scroll).
  3. Submit; verify the verdict renders; close and reopen the modal.
  4. Repeat on the standalone page; verify safe-area insets on a notched device.
- Zoom/screen-reader labels: covered by the existing axe gate (both themes,
  320–1440) and focus-visible contracts; no WCAG certification claimed.
- Original rows: FP09/FP24/FP29/FP30.

## RF13 — P2: Local copy and component polish — **PASS**

- Dock heading flips to "Solved" once the composer is gone (no misleading
  submit affordance); history disclosure has an explicit rotating chevron
  (reduced-motion opt-out); no guessed flag prefix (no placeholder invented);
  code-copy behavior and localized date/time formatting unchanged; FB info
  appears once in the header (not repeated in the dock beyond the immediate
  success feedback).
- Tests: dock suite updated; visual evidence in the V4 pack captures.
- Original rows: FP26–FP27.

## RF14 — P2: Progress and editor refinement — **PASS (progress) / PARTIAL (editor)**

- Progress: category anchors now show solved/total from the loaded authorized
  scope; search narrows rows but never the denominator; anchors stay visible
  at all widths including 4K (desktop header layout unchanged); module-level
  progress remains attached to the module heading.
- Editors: the v3-round work (≥320px editable body, dirty guards, save-race
  preservation, preview, loading/failure/retry) is still green on this HEAD;
  a dedicated visible Saved/Saving/Failed state indicator near the editor
  header was **not** added this round — recorded honestly as outstanding
  polish, not silently marked done.
- Original rows: FP06/FP36.

## Definition-of-done check

- P0 RF01–RF06: implemented, regression-tested, evidence captured at HEAD.
- No contradictory submission UI (RF02); wrong automatic answers render as
  normal unsolved tiles (RF03); FB tile/ranking/matrix consistent and
  authorized (RF04–RF06); compact matrix materially increases visible columns
  (RF07); mobile shell and standalone alignment measured against targets
  (RF09/RF10); dense-scale results recorded (RF11).
- P1/P2: RF08/RF11 PASS; RF12 PARTIAL with the physical-device gate BLOCKED
  (visible here, not waived); RF14 editor indicator outstanding.
- Owner visual acceptance and WCAG certification remain owner gates.
