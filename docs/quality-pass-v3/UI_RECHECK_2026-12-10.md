# UI requirements recheck — 2026-12-10

## Verdict: partial implementation, changes required

Intent: verify the current aCTFb UI against all twelve corrective v3 specifications,
not infer compliance from the previous test totals or screenshot count.
Reviewed baseline: `7fce4f9` / implementation `eb99e89`, plus the fixes described below.
No owner visual approval or WCAG certification is implied.

The main agent reproduced and implemented the fixes below. Initial read-only audit
attempts were stopped when the owner requested no subagents; the implementation
worker failed with a revoked API key and made no changes. All fixes and the final
verification in this recheck were performed by the main agent.

## Second fixes round — 2026-12-10 (same day, uncommitted diff)

Every item below has a failing regression test first, then the fix, then green
verification. Task ledger: `docs/quality-pass-v3/REMAINING_FIXES_PLAN.md`.

| Gap | Fix | Evidence |
|---|---|---|
| Unsaved operator edits (P1) | `AdminTemplateEditorPage.vue` + `AdminSitePage.vue` use `useEditorPageGuard` (dirty navigation + beforeunload); saves baseline the submitted revision so a late save never clobbers newer edits; late validate/preview results are discarded when the manifest changed; publish no longer full-reloads over newer edits. | Template/site page tests failed before the fix (obsolete validation presented as current), then passed. |
| Incomplete discovery (P1) | `AdminBoardPage.vue` fetches all module pages (offset loop) and shows "Selected module is unavailable" instead of silently substituting another module. `AdminAccessGroupsPage.vue` gains "Load more groups" with per-query stale-token guards. `ReviewSubmissionsPanel.vue` tracks per-source TASK/PENTEST offsets/total with "Load more submissions", a loaded counter, partial-load error and authorized task-title resolution (never a raw UUID). `AdminUsersPage.vue` gains offset pagination with stale-token guard. | New failing tests for each surface; green after fix. |
| Cross-tab session coordination (P1) | New `shared/api/sessionCoordination.ts`: Web Locks (`actfb.auth-cookie.v1`) serialize cookie writes; BroadcastChannel (`actfb.auth-lifecycle.v1`) broadcasts only `{v:1,type,source,id}` lifecycle events with a localStorage-storage fallback (deduplicated by id) when BroadcastChannel is unavailable; lock rejection is not retried. Client refresh is generation-guarded so an in-flight refresh cannot resurrect a session after logout and a prior-account keyed write is never retried after identity change; `session.ts` guards init/signIn/signUp/signOut/refreshUser. AppShell unmounts private editors before redirect on auth loss and keys RouterView by `userUuid:viewKey`. | Unit tests including no-Web-Locks and no-BroadcastChannel fallbacks; `quality-v3-session-tabs.spec.ts` real-browser multi-tab journey passes. |
| Answer replacement (P1) | `useTaskEditorForm.submit(replacementConfirmed)` requires a ConfirmDialog ("Replace accepted answers?") when configured answers exist and input is non-empty. Cancel preserves typed values and sends zero writes; confirm sends exactly one submission. Wired into page and dialog editors. | New failing test (previously saved without confirmation), then green. |
| Own manual evidence (P2) | `SubmissionHistory.vue` opt-in `showSubmittedText` renders the authorized own submitted text as safe text for MANUAL/INSTANCE report formats only; FLAG submission text is never rendered. | Unit coverage; TaskPage enables the prop only for the manual/instance formats. |
| Secondary UI (P2) | Mobile users `<ul data-slot="users-compact">` composition; YAML editor gutter with scroll-synced line numbers (aria-hidden) and `aria-label` on the template file input; duplicate Studio "Open board" sidebar entry removed (page's "View as participant" is the single entry); Register/ConfirmEmail real recovery copy ("Verification link is incomplete" + `/profile` link); legacy access alert now states the actual discovery/registration policy ("Custom access rules", discovery/registration described) instead of claiming an "old combination"; rating-hidden copy reworded. | Unit regressions failed before each fix, then passed; `quality-v3-secondary.spec.ts` real-browser phone users + YAML keyboard/a11y checks pass. |
| IME / keyboard | `isComposing` / `keyCode 229` guards in SearchPicker and MarkdownEditor link row so Enter/Esc do not act during text composition. | Unit coverage; manual physical-device verification still outstanding. |
| Accessibility | Specimen `role="status"`; sanitizer permits `tabindex="0"`, `role="region"`, `aria-label` restricted to "Code block"/"Table" (strict value tests enforce exact values); markdown code/table scroll regions are keyboard-focusable with labels. | `quality-v3-accessibility.spec.ts` passes both themes × 320/768/1440 plus public sign-in/confirm-email with pinned axe-core 4.10.3 (`E2E_AXE_PATH`, test-only dependency). |

Second-round verification:

- `cd frontend && bun run test`: **114 files / 1135 tests passed**.
- `cd frontend && bun run build`: typecheck and production build pass (1.5s).
- `go test ./...`: 50 packages `ok`; `go vet ./...`: clean. Frontend-only diff; baseline gates re-run per repo rules.
- Real-backend journeys on the final diff: `quality-v3-workspace.spec.ts` + `quality-v3-resume.spec.ts` **2 passed (25.8s)**; `quality-v3-matrix`, `quality-v3-accessibility`, `quality-v3-secondary`, `quality-v3-session-tabs`, `quality-v3-compliance`, `quality-v3-primitives` **8 passed / 1 skipped (stress case project-guarded)**.
- Combined multi-spec runs can still trip the 60/min per-IP `/auth/refresh` limiter; suites now use a shared `signInWithCooldown` helper that honors `Retry-After` for confirmed 429s only (never retries an uncertain write) instead of weakening assertions. Per-suite runs are the honest green path and are documented as such.
- E2E evidence dir for this round: `artifacts/ui-fixes-2026-12-10/` (local, uncommitted).

Still unverified (recorded honestly, not passed): physical keyboard/mobile IME on real
devices, screen-reader walkthrough, INSTANCE/provider lifecycle acceptance, review-verdict
end-to-end journey, owner visual approval, WCAG certification.

## First recheck round — defects fixed

| Requirement | Reproduction / defect | Change and evidence |
|---|---|---|
| L01–L03, O02 | Module data survived logout; a late initial read or background refresh could commit under a different principal. The previous account capture protected only the resume hint. | `useModuleTasks.ts`: synchronous route/account query identity, invalidation of request generations and private state. Three failing regression tests became green. Public initial reads remain supported. |
| L03, U05, Q09 | The task reader retained protected task content/local report after logout. | `TaskPage.vue`: synchronous principal-aware invalidation clears task, module, permissions and own history, unmounting the composer. New real-router regression failed before the fix. |
| U05–U06, L02–L03 | Returning to an already-open task did not revalidate it; the module refreshed but the task could remain stale. | Task reader subscribes to scoped task invalidation and coalesced focus/visibility events. Refresh preserves the composer/draft on a successful read or transport failure; authoritative 401/403/404 removes protected content. Tests cover focus update, draft retention and revocation. These are component tests, not a new two-tab backend journey. |
| A03–A04, L05 | Board/module/task editors marked the latest local form clean when an earlier submitted revision finished saving. Later edits could bypass dirty-navigation protection. | All three form composables baseline the serialized submitted revision. Three deferred-response tests failed before the fix, then passed, including returning to the submitted revision becoming clean. Does not close the separate create-route/remount or operator-editor issues below. |
| U01, C02 | At 768–1023px, the Scoreboard link was `lg:block` while the shell navigation trigger was `md:hidden`: neither route entry was visible. | `ParticipantHeader.vue` uses `md:block`. Real-browser isolated header test measures visibility at 768, 900, 1023 and 1440. Synthetic authorized context is explicitly labelled, not backend authorization evidence. |
| A04, V02 | The phone visual editor was 160px high; desktop authoring override was 256px, below 240/320px targets. Source mode also had a 160px floor. Visual prose used 13px/20px. | Production editor now has a 240px phone / 320px desktop minimum, visual prose 16px/25px. Removed contradictory authoring override and source utility. Browser tests measure Visual and Source at 390/1440. |
| C01 | DOMPurify removed an ordered list's starting number. A new DOM-based unit test passed incorrectly; Chromium reproduced `start=null` for an authored list beginning at 7. | Markdown sanitizer permits validated integer `start` only on `ol`. Browser regression proves authored numbering survives and invalid/non-list attributes are removed. Raw HTML remains escaped; no sanitizer bypass added. |
| A05, E02, L01 | One failed TASK/PENTEST submission source was silently ignored; an empty successful source produced “Nothing in this queue.” | Review panel exposes the partial failure with Retry, retains available results and labels the incomplete empty result honestly. Regression failed before the fix. Queue pagination remains incomplete. |
| A05, C04 | Review report text was entirely monospace and the UI retained the explicitly prohibited backend/idempotency/download-architecture prose. | Report uses readable proportional text, architecture copy removed, Accept is the primary action, confirmation describes the participant/team consequence. Focused regression covers evidence and removed copy. Task-title resolution and layout are still partial. |
| V04, U06, E03 | A 400/422 validation rejection discarded the editable flag. The old test explicitly required the incorrect behavior. | Preserve the rejected value only in the in-memory input for correction. No feedback/history echo or persistence. Existing clearing on actual verdict and same-key network retry stay intact. Updated test failed before the fix. |

## Requirements coverage — not a blanket acceptance

Note: the "Second fixes round" table above supersedes the per-row assessments
below wherever it closes the named gap (e.g. A04 answer confirmation, A05/A06/A02
pagination and compositions, A07/L05 operator guards and YAML line numbers, L03
cross-tab session coordination, C04 legacy-policy copy, O05 missing-token recovery).

“Implemented subset” means the named path has source/test evidence, not that every
sentence of the requirement or its full browser journey passed. “Partial” includes
confirmed missing behavior, not merely missing screenshots.

| IDs | Current assessment / next gate |
|---|---|
| V01 | Semantic Industrial/Graphite tokens and primitive contrast checks implemented; full feature-surface contrast/visual review remains partial. |
| V02 | Shared proportional fonts and numeric treatment exist; editor prose corrected here. All heading roles/Cyrillic/native-screen review remains partial. |
| V03 | Reading/workspace/table compositions exist; complete secondary-form width/rhythm acceptance remains partial. |
| V04 | Shared controls and isolated keyboard/contrast tests pass. Flag validation retention corrected. Full announcement/target-state audit remains partial. |
| V05 | Production-component specimen exists, but does not cover every requested domain state. No blanket anti-AI/visual acceptance. |
| U01 | Context switchers/account menu implemented; tablet Scoreboard entry corrected. Duplicate participant entry in Studio still present. |
| U02 | Membership grouping and validated per-account Continue implemented; prior real resume journey remains baseline evidence. |
| U03 | Module-first board, compact standing and leave overflow implemented. Team/access edge browser gates remain partial. |
| U04 | Compact grouped grid/search/category anchors implemented; prior 80/150-task geometry evidence exists. Search remains explicitly loaded-page scoped with Load more. Full Q02 journey remains partial. |
| U05 | Shared modal/standalone reader and URL/history paths implemented. Identity invalidation and task revalidation strengthened here. Real multi-tab/dirty/session/keyboard gates are not all complete. |
| U06 | Specialized FLAG/manual/runtime composition implemented in part. Own submitted manual text is not displayed by `SubmissionHistory.vue`; runtime/file states need real fixtures. |
| A01 | Contextual Studio shell exists; `shellNavigation.ts` Open board and `AdminBoardPage.vue` View as participant duplicate the destination. |
| A02 | Dense desktop table and genuine mobile list implemented. Studio module picker fetches only the first 100 modules and discards pagination. |
| A03 | Board/module forms and dirty guards exist; in-flight-save baseline corrected. Create followed by edit-route remount needs a concurrent-typing browser test. |
| A04 | Tabbed task editor and write-only initialization exist; canvas corrected. Explicit existing-answer replacement confirmation remains missing. |
| A05 | Evidence/review flow exists; partial-source visibility and copy corrected. Queue pagination, task-title lookup and full responsive decision workflow remain partial. |
| A06 | Scoped staff/access UI exists. Users remain a six-column table rather than the specified mobile composition; access-group members read only one 100-item page. |
| A07 | Operator error classification exists. Template/site editors lack complete dirty-route protection; YAML has no line numbers. Confirmed unsaved-work hazards below remain. |
| S01 | Authorized paged matrix, pinned identity, page-labelled search/sort and mobile ranking default implemented. Full team/visibility browser matrix remains partial. |
| S02 | Additive bounded contract implemented with prior PostgreSQL/authorization evidence. No backend contract changes in this pass. |
| S03 | Blocked for canonical historical/module ranks across sources without reconstructible history; do not fabricate charts. |
| S04 | Prior sparse 100/500-subject stress exists; dense solved response/query-plan and complete real-team gates remain unverified. |
| E01 | Typed normalization, unsafe-text suppression and client tests implemented; not every domain path is fully integrated. |
| E02 | Local alerts/field errors/stale indicators implemented in part. Review partial-load distinction corrected; full single-announcement audit incomplete. |
| E03 | Validation/401/idempotency behavior exists; flag input retention corrected. Real browser 409/413/415/5xx recovery remains partial. |
| E04 | Semantic status tokens exist in both themes; isolated contrast gate rerun. Whole-app feedback consistency remains partial. |
| E05 | Shared feedback components exist; feature adoption and exhaustive accessible announcements remain partial. |
| E06 | Unit and selected real-browser/domain evidence exists; mandatory fault/recovery cases are not all covered. |
| L01 | Module/task identity invalidation and review partial loads corrected. Whole-app async state audit incomplete. |
| L02 | Scoped task focus/channel refresh corrected; operator/review query races and all cache identities remain partial. |
| L03 | Module/task principal changes now purge content. Per-context single-flight refresh is not proof of safe cross-tab refresh rotation/logout coordination; session-level cross-tab audit still required. |
| L04 | Modal/history and Continue paths exist; durable Studio filter/page/scroll restoration is not fully verified. |
| L05 | Three metadata-editor save races corrected. Template/site dirty navigation and response overwrite hazards remain. |
| L06 | Keyed FLAG retry implemented; no invented ETag/conflict protection. Full concurrent review/edit/write reconciliation gates remain partial. |
| L07 | Prior modal cycles/stress evidence exists; real 30-minute session and comprehensive out-of-order/permission journeys unverified. |
| C01 | Safe renderer/highlighting/contained tables exist; ordered-list numbering corrected. Full long-content/image/file/code-copy matrix remains partial. |
| C02 | Native links/dialog/menu semantics exist; tablet nav corrected. IME and full keyboard-only journey remain unverified. |
| C03 | Labels, dependent fields and validation exist; all multi-tab error-summary/focus paths remain partial. |
| C04 | Review architecture copy corrected. Registration's hypothetical deployment copy and Studio “Legacy access” still need cleanup backed by actual policy. |
| C05 | Locale/time formatting exists; schedule/DST/deadline transitions remain unverified. |
| C06 | Isolated keyboard checks pass; clipboard failure/IME/mobile keyboard and full long-content walkthrough not complete. |
| O01 | Confirmation primitives and several workflows exist; full consequential-action taxonomy not reverified here. |
| O02 | Server-backed scoped access exists; reader principal purges corrected. Exhaustive cross-tab role/revocation coverage incomplete. |
| O03 | File API/components exist; mixed failures/cancel/413/415/download authorization not exercised here. |
| O04 | Native specialized components and honest provider/feature failures exist; no real running-provider acceptance in this pass. |
| O05 | Public/auth routes exist. Confirm-email without a token lacks the specified explicit missing-link recovery presentation; session/dirty flows remain partial. |
| O06 | Existing backend role/operation suites pass, but supported end-to-end file/provider/role scenarios remain partial. |

## Remaining confirmed work, in priority order

Updated after the second fixes round: items 1–6 of the earlier list are implemented
with regression evidence above (see `REMAINING_FIXES_PLAN.md`). The review-verdict
journey (former item 2) was delivered on 2026-12-11; see the additions note below.
What remains:

1. **Unverified acceptance gates:** physical keyboard/mobile IME on real devices,
   screen-reader walkthrough, real error/conflict/file/provider states and
   long-session gates are still outstanding.
2. **Owner visual acceptance:** the corrective spec's visual gates require owner review;
   tests do not imply visual approval, and none has been given.

## Additions — 2026-12-11 (review-verdict journey, pentest source fix, fresh pack)

- **Review-verdict end-to-end journey:** new
  `frontend/e2e/quality-v3-review-verdict.spec.ts` (real backend, **1 passed**,
  9.9–15.8s across runs). Covers: real participant manual submissions; participant
  pending state and own submitted text; operator queue showing resolved names and
  **never raw UUIDs**; evidence-read gating of verdict controls; cancel-sends-no-write;
  one confirmed reject and one confirmed accept with messages; participant sees
  authoritative REJECTED/ACCEPTED verdicts, reviewer messages, 60-point award and own
  text; server score and scoreboard matrix consistent. Live captures under
  `artifacts/ui-fixes-2026-12-11/review-verdict/`.
- **Real backend defect found and fixed by the journey:** the review queue showed a
  permanent "Some submissions could not be loaded · Access denied" on every board
  without pentest modules, because the PENTEST listing returned 403 for an empty
  module set. `internal/instances/pentest_query.go` now returns an empty page for a
  board with no PENTEST modules and keeps 403 for genuinely unreadable modules;
  regression test `TestPentestListWithoutPentestModulesIsEmptyNotForbidden` failed
  before the fix (`boards: forbidden`), then passed. The existing adapter privacy test
  was updated to assert the leak-prevention property directly (cross-board list yields
  an empty page, never rows). Clean-env `go test ./...`: 50/50 packages ok, vet clean;
  with a test DSN, `internal/access`, `internal/authretention` and `internal/instances`
  all pass serially (an initial parallel-DSN run hit PostgreSQL `out of shared memory`
  — an environment limit, not a code failure).
- **Fresh evidence pack for the final state:** `artifacts/v3-pack-2026-12-11/`
  (ZIP `artifacts/v3-evidence-pack-2026-12-11.zip`, local and uncommitted): 44 PNGs,
  both themes, module grid at 320/390/768/1024/1280/1440/1920/2560/3840, FLAG modal,
  standalone task, boards catalog, scoreboard, Studio table/list, Studio review
  evidence and public sign-in; real fixture verdicts; 0 runtime errors, 0 document
  overflows, PIL dimension pass 44/44, sha256 manifests, contact sheets, machine
  manifest. Capture-only: still no visual approval.

## Fresh verification

- `go test ./...`: 50 packages reported `ok`; cached results explicitly retained by Go.
- `go vet ./...`: no output, success. No backend/migration edits; this is not a new
  empty-database migration or real-PostgreSQL acceptance run.
- `cd frontend && bun run test`: **110 files / 1105 tests passed**.
- `cd frontend && bun run build`: typecheck and production build pass; existing lazy
  Markdown editor chunk warning remains (about 504 kB minified / 159 kB gzip).
- `E2E_BASE_URL=http://127.0.0.1:15187 E2E_CHROMIUM_PATH=/usr/bin/chromium
  E2E_V3_EVIDENCE=../artifacts/ui-recheck-2026-12-10 bun run test:e2e --
  quality-v3-compliance.spec.ts quality-v3-primitives.spec.ts --project=chromium`:
  **3 passed**. Component-only synthetic authorized context; not backend business evidence.
- The three metadata save-race tests, three module identity tests, two initial task
  identity/focus tests, review partial-load/prose tests, flag validation test and
  Chromium numbering/tablet/canvas checks were observed failing before the relevant fixes.
  Additional task revocation/transport tests cover the resulting boundary.
- Real disposable backend rerun: `quality-v3-resume.spec.ts` **5.4s** and
  `quality-v3-workspace.spec.ts` **19.1s**, **2 passed (25.0s)**. Real fixture creation,
  enrollment, modal/standalone writes, 20 cycles and response-loss retry are exercised;
  no accepted verdict or permission response is mocked in these journeys.
- Legacy authoring regression: combined `desktop-workspaces.spec.ts rich-text-editor.spec.ts`
  produced **18 passed / 2 failed / 9 skipped / 17 not run**. All 17 applicable desktop
  workspace tests and desktop rich-text passed. The two phone failures were actual per-IP
  `/auth/refresh` 429s, not geometric assertion failures: the navigation helper checked
  the URL before the asynchronous sign-in redirect, and rich-text's token helper does
  not retry a 429. No production limiter was disabled to get a green run.
  Separate recovery runs then passed: desktop-workspaces phone **5 passed / 17 project
  guards skipped (11.6s)**; rich-text phone **1 passed (13.7s)**. Thus every applicable
  authoring test passed on this diff across those runs, but the combined-run harness
  fragility remains, and is not reported as a single all-green command.

The 288-image pack is valid evidence of `eb99e89`, **not** of these subsequent fixes.
New isolated screenshots are under `artifacts/ui-recheck-2026-12-10/`; artifacts,
credentials and archives remain local and uncommitted.
