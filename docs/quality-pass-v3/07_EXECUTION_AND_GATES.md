# 07 — Execution, mandatory gates and reporting

Read 08–12 before execution. Their cross-cutting requirements and Q journey gates apply at each stage, not only P2.

## P0.0 — inspect and establish baseline
Read AGENTS.md, current docs, previous redesign plan and latest worktree. Respect uncommitted changes. Inventory route/layout components, current primitives and actual API permissions, list exact files to change, test commands and fixture mechanisms. Update conflicting presentation guidance (Proxier/split default) without deleting other repo rules. Verify current captures vs latest checkout; note divergences. Use disposable backend fixture, no real production edits. Never claim a source inspection you did not perform.

## P0.1 — visual primitives and shell
Implement semantic tokens, typography, button/input/menu/dialog, state hierarchy and shell. Capture specimen both themes normal/hover/focus/error/disabled. Verify navigation and contrast. Implement/reuse typed error normalization, semantic feedback, explicit async states and accessible notifications from 08–09; capture specimen and run the relevant Q gates from 12. Delete obsolete style rules and contradictory layouts rather than stacking overrides.

## P0.2 — module and modal vertical slice
Implement compact module grid/anchors/filter, stable route-driven dialog, standalone task link, shared content/composer, server verdict and cross-tab refresh. Fix actual long-answer composition. Use full page for complex work as appropriate. Do not retain legacy split as default. Deliver real end-to-end screenshot evidence before spreading the layout. No fake acceptance. Include error/unknown outcome, cross-tab, permissions, dirty state, content and keyboard checks from 08–12.

## P0.3 — Studio
Replace table actions and duplicate navigation, mobile list, module selection/search, verify with 80/150 tasks. Run actual edit/publish/unpublish flows against disposable fixtures and assert server state; no destructive test against real data.

## P1 — scoreboard and participant entry
Audit contract then implement authorized matrix and ranking; historical graph only from real events. Add catalog/resume/board fixes. Run server and frontend tests for scope, hidden state, teams and consistency. If API blocked, document and mark feature incomplete, don't paint placeholder matrix. Work may proceed on other independent items.

## P2 — complete the rest
Editors, review, admin, public/auth, all responsive and capability-specific states, copy cleanup. No universal PageHeader; purpose-built composition. Recheck all fix-register rows. Remove dead split-workspace code only after checking no route or legitimate complex module depends on it. Run regressions in both themes.

## Quantitative acceptance targets (ordinary fixture, not arbitrary long content)
| Gate | Expected |
|---|---|
| 1440×900 module first category | y <=230px; report actual value |
| 1440 module tile | 76–92px typical height, 4–6 columns, points 16px |
| Open FLAG desktop | centered modal ~680–800px, no grid reflow/scroll jump |
| Standalone task | real URL, direct/refresh and new-tab work; no duplicate composer |
| Mobile task | full-screen/near-fullscreen, keyboard does not hide controls |
| Close / Back | same filter/scroll, focused tile restored; direct-entry close safe |
| 1440 Studio | 44–52px typical row, >=10 visible rows, no action wrapping |
| 390 Studio | 64–80px typical row, accessible actions and no cropped columns, <=7200px total ordinary 80-row full page or justified accessible pagination |
| Task prose | <=72–80ch typical, no 1500px lines at 4K |
| Scoreboard | real matrix with pinned identity; authorization tests |
| Long editor | min 320px desktop, 240px mobile; long report >=160px phone |
| 320/768/1024/1440/4K | actual usable screenshots, no document overflow except justified contained 2D content |
| Theme | Industrial + Graphite, no hardcoded feature palette, persisted preference |

Do not game metrics with hidden tasks, zoom, tiny text, fake fixtures, offscreen controls or hardcoded viewport-specific screenshots. Long authored content may legitimately exceed height targets; record measured exception. Inspect screenshots at native size, not only contact sheets. Automated screenshot diff does not itself assess visual quality. Run actual repository formatter/lint/typecheck/unit/e2e/backend tests as available; report exact commands, outputs and failures. Manual checks: keyboard/dialog focus, browser history, screen reader smoke test, mobile keyboard, 200% zoom, contrast, multi-tab, responsive list and actual submissions. No accessibility certification claim.

## Deliverables
1. Source changes with coherent commits/diffs, documentation updated and current route/API mapping.
2. Before/after screenshots named by role/viewport/state, plus full page where density matters. Include original baseline name and exact fixture/viewport/DPR/theme/commit. Capture 320/390/768/1024/1280/1440/1920/2560/3840 on relevant reference screens; other screens representative phone/desktop plus edge cases. No screenshots of secrets.
3. `REDESIGN_V3_REPORT.md`: every fix ID and screen register status, evidence path, actual measured results, tests, API changes/migrations and authorization checks, decisions/limitations, known bugs. Explicitly distinguish complete, failed, blocked, unverified. Do not call a missing fixture passed.
4. ZIP of resulting screenshots and report, not only screenshots of perfect states. Keep product functionality and accessibility regressions visible. Do not claim owner acceptance.

## Stop conditions / reject criteria
Reject CSS-only repaint, new default split task layout, fake matrix/history, stacked Studio actions, horizontal cropped mobile Studio, reset of module context on task close, inaccessible dialog or fake new-tab control, arbitrary feature HEX, hidden access policy bypass, exposed secrets, fake saved/verdict, undocumented backend changes, or AI-generic filler. Fix before presenting as complete; if blocked, document and deliver partial work with exact remaining blockers rather than silently marking done.
