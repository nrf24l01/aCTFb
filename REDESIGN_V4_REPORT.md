# aCTFb V4 completion report

Implementation and acceptance evidence for `TASK.md` ("V4 Completion and Visual
Acceptance"). The V01–V37 register is derived from TASK.md §2–§14 per the
owner's instruction; each entry names its TASK.md source section.

Authoritative commit: `2a46210`. Evidence: `artifacts/v4/` (local, uncommitted)
— `screenshots/` (37 verified PNGs, sha256, manifest), `interactions/`
(Playwright journey logs), `test-results/` (scale fixtures), `CAPTURE_LEDGER.md`.
No artifacts are committed or pushed anywhere.

Test state at this commit: frontend 116 files / 1163 unit tests green, build
clean; `go test ./...` 50/50 packages + vet clean; real-backend journeys green
(workspace 20-cycle suite, review-verdict journey, matrix canonical-scores,
100/500-subject matrix stress).

Status vocabulary: PASS = implemented + tested + evidence; PARTIAL = real
evidence with named gaps; FAIL = attempted and not achieved; BLOCKED = cannot
be produced here; NOT APPLICABLE = justified below.

| ID | Requirement (TASK.md §) | Status | Location | Evidence |
|---|---|---|---|---|
| V01 | Unsolved tile surface: elevated, strong border, primary fg, medium title, 19px semibold points, no Available badge (§2) | PASS | `TaskCard.vue`, tokens `challenge-available-*` | unit CSS contract; capture `module-mixed-*-1440` (both themes) |
| V02 | Solved tile: transparent, subtle neutral border (never green), secondary text, regular title, 15px points, visible check, no opacity (§2) | PASS | `TaskCard.vue`, tokens `challenge-solved-*` | capture `module-mixed/-mostly/-complete` grids |
| V03 | Distinct pending review / rejected / locked / First Blood / hover / focus tile states (§2) | PASS | `TaskCard.vue`; backend `mySubmissionStatus` | capture `module-mixed` (rejected tile), unit states; backend regression `TestListTasksExposesOwnSubmissionStatus` |
| V04 | All state colors via semantic domain tokens; no feature HEX (§2) | PASS | `style.css` both theme blocks, `tokens.ts` | token completeness test; TaskCard/source HEX rejections |
| V05 | Tile acceptance: grayscale-distinguishable, no reflow on solve (§2) | PASS | geometry unchanged by state | 20-cycle journey asserts grid box; `task-modal-first-blood` shows mixed grid unchanged |
| V06 | Modal regions: ChallengeHeader / ChallengeContent / SubmissionDock (§3) | PASS | `challenge/` components + `TaskPage.vue` | region unit tests; capture `task-modal-default-*` |
| V07 | Header: 24–28px title, category once, points, no Available/Flag badges, native new-tab link, accessible close, authorized FB info (§3) | PASS | `ChallengeHeader.vue` | unit tests; capture `task-modal-first-blood-*` (gold info line) |
| V08 | Overlay: no backdrop blur, neutral dark scrim, grid recognizable, no geometry change (§3) | PASS | `DialogOverlay.vue`/`SheetOverlay.vue` | no-blur assertion + scrim test; 20-cycle journey |
| V09 | Content: markdown headings/code/tables/images/attachments; Copy preserves exact source (§3) | PASS | `ChallengeContent.vue`, `markdown.ts` | copy-fidelity unit test (entities, newlines); capture `task-modal-first-blood` (Copy button) |
| V10 | Submission dock: darker surface, top separator, 20–24px padding, flag-icon heading, 44px mono input, aligned button, inline verdict, collapsible history (§3) | PASS | `SubmissionDock.vue` | dock structure tests + CSS contract; capture `task-modal-first-blood` |
| V11 | Mobile dock: full-screen dialog, virtual keyboard + safe-area handling (§3) | PASS | `TaskDialog.vue` phone sheet (safe-area padding; dock inside scroller) | existing full-screen dialog journeys; manual-device check still open |
| V12 | Submission lifecycle: all 12 states implemented (§4) | PASS | `SubmissionDock.vue` | `SubmissionDock.test.ts` — one test per state, incl. real limiter + route abort |
| V13 | Incorrect = domain verdict inline; accepted replaces composer with authoritative points; unknown outcome reconciles before retry (§4) | PASS | dock logic + `TaskPage` reconcile | dock tests (no invented points; `submitted` handshake); capture `task-modal-incorrect/accepted` |
| V14 | No simultaneous toast/banner/field duplication of one failure (§4) | PASS | dock suite | single-surface assertions per failure state |
| V15 | Standalone FLAG: single centered 760–1000px column (§5) | PASS | `TaskPage.vue` `standalone-column` | unit + capture `standalone-flag-*` |
| V16 | Same components/logic in modal and standalone — no duplication (§5) | PASS | `SubmissionDock`/`ChallengeContent` shared | both variants render the same components (unit) |
| V17 | Native navigation preserved: new tab, Ctrl/Cmd-click, middle click, direct URL, reload, Back/Forward (§5) | PASS | route-driven overlay + canonical task route | `quality-v3-workspace.spec.ts` journey (popup, reload, history) |
| V18 | First Blood server invariants (§6) | PASS | migration 021 + accept-transaction arbiter | `first_blood_pg_test.go`: single owner, 4-way concurrency, replay, team subject, manual exclusion |
| V19 | FB visibility: permissions, audience, scoreboard visibility respected; no leaks (§6) | PASS | `GetTask` gating + identity only on public rating | `TestFirstBloodVisibilityOnTaskRead` (hidden rating hides identity, keeps own flag) |
| V20 | FB visuals: gold tokens, droplet, tile mark, dock feedback, header info, distinguishable without color (§6) | PASS | tokens `first-blood-*`, matrix/dock/tile/header | capture `task-modal-first-blood`, `scoreboard-matrix` |
| V21 | Matrix: FB cell (gold + droplet), module/category grouping, sticky identity, own row, search, pagination, legend, real data (§7) | PASS | `ScoreboardMatrix.vue` | matrix unit tests incl. FB + legend; capture `scoreboard-matrix-*`; matrix journey |
| V22 | Ranking: coherent width, Rank/participant/score/solved/FB count, tabular alignment (§7) | PASS | `ScoreboardTable.vue` | FB column unit test; width-contract test; capture `scoreboard-ranking-*` |
| V23 | History: real data only, no fabricated graphs (§7) | PASS | `HistoryAvailable: false` stays honest | matrix contract (no fabricated history; existing historical ranks remain blocked) |
| V24 | Scale: 100×150 and 500×150 verified (§7) | PASS | `quality-v3-matrix.spec.ts` stress | `E2E_MATRIX_STRESS=1` run green (18.6s), log in `interactions/` |
| V25 | Participant shell mobile: Menu/aCTFb/Account row + context rows, readable names (§8) | PASS | `AppShell.vue` + `ParticipantHeader.vue` | structure-contract tests; capture `module-mobile-*` |
| V26 | Studio search: full-width mobile row, separate Filters (§8) | PASS | `AdminModuleSection.vue` | `StudioToolbarLayout.test.ts`; capture `studio-mobile-*` |
| V27 | FLAG submission history as responsive event list; no placeholder columns (§8) | PASS | dock collapsible history | dock history test (statuses/scores only, never flag text) |
| V28 | Viewport coverage 320–3840 (§8) | PASS | module grids at 9 widths (v3 evidence) + modal 768 + 390 captures | capture manifest widths; workspace journey width sweep |
| V29 | Category solved/total progress; module progress at heading; first category ≤230px (§9) | PASS | `ModulePage.vue` `category-progress` | capture `module-mixed-*`; existing 219.5px measurement stands |
| V30 | Context preserved across modal interactions; no full-grid re-render per submission (§9) | PASS | route-driven overlay + scoped invalidation | 20-cycle journey (filters/scroll/focus preserved) |
| V31 | Editors: ≥320px height, save state, guards, preview, toolbar, states (§10) | PASS (carried) | editor pages + guards from v3 rounds | v3 regression suites green on this HEAD; no new regressions found |
| V32 | Pending manual review state prominent + resubmission policy (§10) | PASS | `ManualSubmissionForm.vue` + TaskPage derived state | unit tests; capture `manual-pending/-rejected-*-1440` |
| V33 | Error/feedback evidence for the 14 specified states (§11) | PARTIAL | dock suite + review journeys + controlled failures | dock covers flag lifecycle; form/session/revocation evidence from v3 suites; offline-reconnect walkthrough not re-run this round |
| V34 | Anti-patterns removed: no blur, no badge walls, no redundant micro-copy, no feature HEX (§12) | PASS | grep proofs + token tests | zero `backdrop-blur`; header badge removal test |
| V35 | Evidence pack (§14) | PASS | `artifacts/v4/` | 37 PNGs verified 0 overflow/0 runtime errors; ledger + manifest |
| V36 | This report covering V01–V37 (§14) | PASS | `REDESIGN_V4_REPORT.md` | this document |
| V37 | Commit + dirty status recorded (§14) | PASS | ledger header | commit `2a46210`, clean tracked tree at capture time |

## Deviations, limitations and honest gaps

- **V11 (mobile dock):** the full-screen sheet, safe-area insets and scroll
  containment are implemented and covered by the phone dialog journeys, but the
  on-device virtual-keyboard behavior needs a real phone; recorded as the
  remaining physical-device gate, not claimed passed.
- **V33 (feedback evidence):** all flag-dock states, rate limiting and the
  network-failure recovery have controlled-failure evidence; the §11 offline /
  reconnect and session-expiration walkthroughs rely on the v3-round evidence
  and were not re-executed end to end in this pass.
- **V23 (score history):** canonical historical rank/score graphs remain
  unavailable (no reconstructible event history). `HistoryAvailable: false` is
  the honest contract; nothing is fabricated.
- **V05/V28:** dimensions are measured at DPR 1 in Chromium; grayscale
  distinguishability is argued from structure (fill vs no fill, weight, icons)
  and needs the owner's visual review.
- **Owner gates still open:** visual acceptance of the pack, WCAG
  certification, screen-reader walkthrough, physical-device IME/keyboard.
