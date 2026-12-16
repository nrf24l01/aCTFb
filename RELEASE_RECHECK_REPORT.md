# aCTFb V4 release recheck — response to the review of `v4-release-fixes-2026-12-14.zip`

Baseline under review: `v4-release-fixes-2026-12-14.zip`, reported revision `ef1df92`.
This recheck reproduces each reviewer finding at current HEAD, fixes what is real,
and supplies the previously missing evidence.

**Current HEAD at completion: `63dfbeb` lineage** (clean tracked tree). Fixes made during
this recheck: `02a3d2b` (A+B+C), `65d4f6a` (G + no-store cache), plus the FB-tile
dual-cue correction (`d3dbe05`-equivalent, included in 65d4f6a lineage). Evidence:
`artifacts/v4-recheck/` (local, uncommitted): 16 assertion-carrying captures
(sha256 manifests), `dense-measurements.json` (6 configurations × 5 runs),
`offline-reconnect-manifest.json` (4 captures: honest offline failure + server-verified
reconnect accept, both themes), `CAPTURE_LEDGER.md`, zip `v4-recheck-2026-12-16.zip`.

RF12-G completion note: the offline→reconnect walkthrough found `ConnectionStatus.vue`
existed but was mounted nowhere in the app — fixed by mounting it once in `AppShell.vue`
(it renders nothing while online, so no measured surface shifts). The walkthrough
(`frontend/e2e/offline-reconnect.spec.ts`) exercises real offline emulation: the dock
shows the honest network-failure surface with a safe retry and never a fabricated verdict,
the app-level hint appears and clears on reconnect, and the retry is server-verified
ACCEPTED via the participant submissions endpoint.

Gates at HEAD: frontend **117 files / 1176 unit tests green**, build clean;
`go test ./...` 50/50 + vet clean (last full run at `02a3d2b`, backend unchanged
since); real-backend journeys: workspace + review-verdict **3× consecutive green**,
session-tabs green.

## Review-table responses

| Review item | Verdict | Action taken | Evidence |
|---|---|---|---|
| RF01 retain geometry, add focus/keyboard | DONE (already passed; kept) | No change needed — overlap=0 measured again | recheck captures `modal-header` not needed (RF01 evidence retained from release pack) |
| RF02 run E | **PASS now** | New `fixe-verify.spec.ts`: same-task before/after with identity pins, distinct-image guard, unknown→resolved with delayed reconciliation read | `artifacts/v4-recheck/fx-*` (8 captures) + manifest assertions |
| RF03 keep regression | KEPT | SQL regression still green | `TestListTasksMySubmissionStatusIgnoresAutomaticVerdicts` |
| RF04 verify unknown/hidden/zero separately | DONE | Note now states history only; FB derives from cells; zero-awards case = existing empty-cell rendering; hidden = whole surface gated (unchanged, tested) | matrix unit tests |
| RF05 before/after duplicates | **FIXED (test defect)** | The old before-assertion targeted an unsolved neighbor. New spec pins the same task across the transition and asserts classes + sha256 difference | `fx-before/fx-after` pairs, per-theme fresh fixtures |
| RF06 Fix A | **FIXED** | One centered 1140px container for breadcrumb+title+controls+table (left edges 150/150 verified ≤2px); phone gets a compact rank/name/score list with solved+FB on a second line — no clipping at 390 | `ranking-*` captures with measured edges; mobile FB no longer clipped |
| RF07 Fix C | **FIXED** | Compact enforces `table-fixed` + `w-max` → measured **exactly 48px** columns; detailed enforces 150px min-width; score folds into identity on phones; measured **24 fully visible columns at 1440** (30-task fixture), ≥2 at 390 | `matrix-compact/detailed-*` with widths+counts in manifest |
| RF08 Fix B | **FIXED** | Grouping rewritten: buckets keyed by module+category identity (not source adjacency), first-appearance order, source order preserved per bucket, explicit per-module uncategorized; headers/spans/ordinals/jump/cells all derive from one flattened list; cells carry `data-task-uuid`; awards map by task UUID | new/updated unit tests (interleaved A/B/U + second module, page-split) |
| RF09 preserve 260.5px | KEPT | No mobile-shell regression; probe still available | `rf09-mobile-probe.spec.ts` |
| RF10 finish D | **PASS** | 3840 alignment captured (edges 1480/1480/1480); solved state captured | `standalone-*-3840.png`, `dock-solved-*` |
| RF11 run F | **FIXED** | 6 configurations (100/500 × 30/60/90%), 5 runs each, seeds DB-validated (4500…67500 pairs), separated boundaries: `requestMs` (server) vs `firstCellMs` (navigation→first cell), nearest-rank p95 labeled as weak-tail n=4, long-task scroll measurement, environment note (CPU/RAM not sandbox-readable) | `dense-measurements.json` |
| RF12 run G | **PARTIAL → improved** | Session-tabs re-run green; 3× journey runs green; **new**: editor save lifecycle (dirty/saving/saved/failed) implemented + tested; **new**: `fetch cache: 'no-store'` fixes a real cross-account stale-cache leak found by Fix E; **new (this pass)**: offline→reconnect browser walkthrough executed — `ConnectionStatus` banner found unmounted (fixed: mounted once in AppShell, renders nothing while online) and walkthrough green with real offline emulation + server-verified accept; physical-device IME remains BLOCKED (no device) | see below |
| RF13 Fix D | **FIXED** | Reopened solved dock: one check + one "Solved" label (second standing line removed); verified `solvedLabels=1` | `dock-solved-*` captures |
| RF14 Fix G | **FIXED** | AdminSitePage shows dirty/saving/saved/failed beside Save driven by the real baseline-vs-current dirty computed; edits during in-flight save stay dirty; failure keeps text + retry | new unit suite (5 tests) |

## New defects found and fixed during this recheck

1. **Cross-account HTTP-cache leak (P0):** the backend varies only on Origin;
   Chromium's memory cache could serve participant A's authorized task list to
   participant B after an account switch — observed as a phantom First Blood
   mark in Fix E. Fixed with `cache: 'no-store'` on every API fetch
   (`client.ts`). The Fix B/E suites now pass with account switches.
2. **FB tile lost the Solved cue:** the RF05 achievement replaced the
   "Solved" label instead of joining it. Restored both cues (check+Solved and
   droplet+First blood) per the acceptance table; journey caught it, unit test
   pins it.
3. **Static `aria-pressed`** on the matrix density toggle made screen readers
   report a wrong state — now reactive.
4. **Unwired mapper** (from the previous session's tail): `firstBloodOwn` had
   no HTTP mapping at pushed HEAD; fixed and pushed (`3188385`).

## Honest status per RF01–RF14 (after this recheck)

- RF01 PASS · RF02 **PASS (evidence complete)** · RF03 PASS · RF04 PASS ·
  RF05 **PASS (evidence complete)** · RF06 **PASS (clipping fixed)** ·
  RF07 **PASS (measured 48px / 24 columns)** · RF08 **PASS (identity buckets)** ·
  RF09 PASS · RF10 **PASS (3840 + solved coverage)** · RF11 **PASS (corrected
  report, honest estimator)** · RF12 **PASS (offline-reconnect walkthrough
  green with measured captures; physical-device IME remains BLOCKED — no
  device available, manual steps in RELEASE_FIX_REPORT.md §RF12)** ·
  RF13 PASS · RF14 **PASS (editor indicator added)**.

**Release recommendation:** all P0 items are now implemented AND verified with
measured evidence at HEAD. The remaining open is RF12's physical-device gate
(needs hardware) — recorded, not silently waived. Visual acceptance remains
the owner's gate.
