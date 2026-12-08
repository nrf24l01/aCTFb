# aCTFb — Visual Quality & Ergonomics Pass v3

This is a mandatory corrective specification, not another speculative redesign. Apply it on top of the existing Module-first implementation. It supersedes conflicting presentation instructions in the previous redesign pack; preserve all non-conflicting product, security and architecture requirements. Do not copy reference product branding.

## Evidence and scope

Baseline: `actfb-redesign-screens.zip`, README/COVERAGE/manifest and screenshots from 2026-12-08, base `48189aab1abb99322cae7fc5e49ad842c918101d` plus uncommitted source. 242 PNG captures, six CSS viewports (320,390,1440,1920,2560,3840 widths), DPR 1. Capture README reports zero measured overflow and unhandled errors; this is NOT visual acceptance. Missing team, real running instance, addon, rejected/accepted manual and wrong/accepted flag states remain unverified. Inspect actual working tree and contracts before editing. The repository may have changed since capture; preserve current owner changes. All dimension targets in this pack are proposed design acceptance targets, not measurements of current CSS.

Owner direction: one module is the student's long-lived workspace; tasks grouped into categories; learning and competition use the same UX; Industrial default, replaceable themes; CTFd challenge density, rCTF scoreboard; specialized task/module interactions; modal-first task opening with standalone/new-tab access (latest owner decision). No terminal cosplay, no generic SaaS dashboards.

## Read and execute

| File | Purpose |
|---|---|
| `01_VISUAL_SYSTEM.md` | Replace weak token usage, typography, hierarchy, controls, page composition |
| `02_PARTICIPANT.md` | Shell, catalog, board, module grid, detail, every submission state |
| `03_STUDIO_ADMIN.md` | Rebuild dense task table, navigation, editors, reviews, all admin screens |
| `04_SCOREBOARD.md` | Real rCTF-inspired scoreboard, backend contract and privacy |
| `05_RESPONSIVE_ACCESSIBILITY.md` | Viewport-specific layouts, keyboard, contrast, long sessions |
| `06_SCREEN_FIX_REGISTER.md` | Screen-by-screen findings and required changes |
| `07_EXECUTION_AND_GATES.md` | Work order, measurable tests, stop conditions, deliverables |
| `08_ERROR_HANDLING_AND_FEEDBACK.md` | Shared error model, placement, feedback, retry and security |
| `09_DATA_LIFECYCLE_AND_SESSION.md` | Loading, stale data, concurrency, drafts, tabs, session and navigation |
| `10_CONTENT_INTERACTION_AND_COPY.md` | Markdown, keyboard, forms, language and time |
| `11_OPERATIONS_AND_EDGE_CASES.md` | Consequential actions, RBAC, file and runtime lifecycle |
| `12_CROSS_CUTTING_QA_MATRIX.md` | Component specimen, 25 journeys, stage gates and evidence |
| `START_PROMPT.txt` | Paste into coding agent |

## Non-negotiable direction

1. Fix shared shell and visual primitives, but do not flatten every page into the same PageHeader/card arrangement.
2. Rebuild the four reference surfaces: module overview, opened FLAG, Studio tasks, scoreboard. A CSS recolor alone is rejection.
3. Scoreboard is a functional feature, not a cosmetic ticket; use real authorized data. If API gaps exist, inspect and implement additive contracts with tests when permitted by the repository's workflow. Never fake production data.
4. Desktop Studio must have compact single-line action cells; mobile Studio must not be a horizontally cropped desktop table. At 1440×900 show at least ten ordinary rows without scrolling after compact headers (or justify a real long-content exception).
5. Modal-first replaces the split workspace. Grid retains position, filters, columns and category context; task offers a real Open in new tab link to a standalone page. Mobile uses full-screen dialog; complex tasks may use the standalone workspace.
6. Ship Industrial and preserve the existing working Graphite theme; no hardcoded palette inside features.
7. Deliver screenshot evidence with real backend plus automated and manual interaction checks. Do not claim user approval or accessibility certification.

Priority: P0 reference screens, shell, core visual system, mobile Studio; P1 scoreboard contract/implementation and participant entry; P2 secondary editors, reviews, administration, public pages and remaining polish. Work in vertical slices; do not wait for a future approval to perform harmless next steps unless repository policy requires it. Record every blocker and stop short of declaring it done.

The attached source screenshots are not redistributed. Use the user's original archive as baseline. No live code changes are included here.

## v3 additions (mandatory)

Read 08–12 in addition to the original screen specifications. These are cross-cutting requirements, not a new redesign direction. Establish shared feedback/data lifecycle in P0 and test each vertical slice before claiming it complete. Preserve existing modal-first and Industrial decisions. The new report is `REDESIGN_V3_REPORT.md`. The previous v2 report, if present, remains baseline evidence. Additional proposals do not establish that the current code is broken; audit actual implementation before replacing working mechanisms. Optional features are conditional on real need and supported API.
