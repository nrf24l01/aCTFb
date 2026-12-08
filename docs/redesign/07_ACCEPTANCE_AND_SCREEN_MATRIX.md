# Acceptance criteria and screenshot coverage

Acceptance requires functional evidence AND visual inspection. A green build is not design approval. Use actual screenshots from running app, not generated concept images. The original archive is a baseline, not a target. Every new surface needs purpose, primary action, hierarchy and meaningful responsive composition.

## Visual acceptance checklist

- [ ] At 1440×900, module is immediately recognizable; at least two typical category rows with compact tiles fit above fold when content allows. No mandatory giant hero/sidebar. With 40 tasks, navigation does not require opening category pages.
- [ ] Page title, category heading, tile title, score, status and metadata have distinct hierarchy; UI uses proportional text, code uses mono. No tiny 10px essential text. Long names wrap without clipped controls.
- [ ] Industrial applies everywhere including portals, charts, Markdown and editors; alternate complete theme changes all semantic colors without changing composition. No feature-level fixed palette literals except documented exceptions.
- [ ] Solved tasks recognizable without color; unsolved tasks remain legible. No excessive badges, nested bordered cards, redundant headings/descriptions, repeated Refresh, decorative icons/KPI or gradient/glow.
- [ ] Major actions clear; destructive and rare actions contextual; no misleading enabled/disabled affordances. Empty/loading/error states visually coherent and actionable.
- [ ] At 320/390px no document horizontal overflow; only explicitly scrollable code/table regions. At 768/1024 split browser, readable task detail; no narrow forced split. At 1920px content not stretched needlessly.
- [ ] Visual inspection against design tokens and reference screens; no unreviewed blanket snapshot updates. Review actual screenshots with real data, not only component catalog.

## Functional gates

- [ ] Same board/module/task components for course and contest; schedule/team/scoreboard shown by authorization and policy, not mode label.
- [ ] Search/filter/category jumps preserve module context; task open/close, direct reload, Back/Forward, expand and narrow layout preserve intended state and focus.
- [ ] Wrong then correct flag, duplicate click, same-attempt network retry, new attempt, already-solved, expired auth, rate-limit and access revoked; server verdict authoritative. No flag/answer/token persistence or logging.
- [ ] Manual pending/rejected/accepted; actual feedback and authorized reviewer evidence. File/runtime disabled and enabled only as supported; no mock successes.
- [ ] Public/join-code/private/audience, unjoined access, team/individual, hidden rating, scoped staff/global admin, no unauthorized data in UI/cache. Test real forbidden API responses, not only hidden buttons.
- [ ] Scoreboard rank/score match backend, own row marked, missing fields not fabricated, matrix/history only if supported, no hidden data or incorrect tie/order logic.
- [ ] Organizer create/edit/publish real task, validation and dirty guard, write-only answers, permission restrictions, safe Markdown, review concurrency handling. Preserve deployment/plugin boundaries.

## Accessibility and performance gates

WCAG 2.2 AA target: ordinary text contrast >=4.5:1, large text >=3:1, applicable meaningful non-text components >=3:1. Test actual rendered pairs (including focus and status); don't assert full conformance from palette. Test keyboard-only flow, accessible names, form errors, focus visibility/not obscured, dialogs and screen reader announcement of verdicts, headings/landmarks/table headers, zoom/reflow at 320 CSS px, reduced motion. Touch targets 44–48px design target; WCAG 2.5.8 minimum 24×24 CSS px subject to exceptions. Automated scans complement manual checks. References: https://www.w3.org/TR/WCAG22/ and https://www.nngroup.com/articles/ten-usability-heuristics/ .

Use a documented local browser/device and fixture sizes for performance comparisons. Target responsive filtering/selection within 100ms on representative 50–100 task fixture (measure, don't guarantee); avoid module-wide rerender/refetch per keystroke. Test large scoreboard separately (100×100 cells minimum synthetic fixture; additional scale if production expects it). Measure rendering and scrolling, avoid polling in background, cancel stale requests, no N+1 per cell. Report actual measurements and any hardware/network limits; no fabricated benchmark. Preserve baseline build/test timings and avoid unnecessary JS weight.

## Screenshot matrix (all original screen groups)

Capture after-state for each original screenshot ID or map it to replacement route/presentation. Preserve original archive filenames in mapping, not necessarily new filenames. D = desktop; M = mobile.

| Baseline | Target / evidence |
|---|---|
| D root 01–04 home/sign-in/register/password-reset | public/auth composition, current deployment messaging |
| D student 01 boards | compact catalog, join/continue |
| D student 02 board-web-application-security | module selection |
| D student 03–05 module mixed/filter solved/unsolved | category grid, real counts, filter, empty filter extra |
| D student 06–07 completed board/module | actual completed state, no forced exit |
| D student 08–11 flag unsolved/accepted/already-solved/rejected | selected pane, same grid position, real verdict |
| D student 12–13 manual empty/pending; 20 manual rejected | long answer, review status/feedback |
| D student 14 scoreboard | canonical ranking; matrix/history if authorized and supported |
| D student 15 profile | grouped settings and theme picker |
| D student 16–18 team/unjoined/denied board | capability-driven sections and access state |
| D student 19 not-found | safe return action |
| D organizer 01–02 admin dashboard/list | navigation shell, actual list |
| D organizer 03 workspace | module master-detail, tasks and row menu |
| D organizer 04–05 board/module editor | dedicated form or appropriate dialog |
| D organizer 06–07 task editor Visual/Source | shared editor, save states, no duplicate Markdown |
| D organizer 08 staff access; 11 audiences | scoped separate screens and pickers |
| D organizer 09–10 manual review/accept | queue, actual evidence, decision confirmation |
| D organizer 12–15 users/edit/groups/members | table/list, role separation, searchable members |
| D organizer 16 integrations; 20 plugins | disabled vs forbidden vs failed, actual capabilities |
| D organizer 17–19 template catalog/editor/preview | YAML workspace, immutable versions and plan |
| M student 01–06 boards/menu/board/module/task/scoreboard | 390px mobile composition, navigation and local table scroll |
| M organizer 01–05 hub/workspace/users/staff/templates | 390px adaptive list/editor, no clipped actions |

Additional cases: 320px reflow, 1024px split window, 1920px desktop, second theme, long Cyrillic task, 60 tasks across 8 categories, 0 tasks, 1 task, network error and loading, large scoreboard, feature-enabled cases only where available, role/access change, keyboard-only and focus restoration.

For each capture include route, role, viewport, theme, fixture identifier, commit SHA, and evidence path. Redact secrets and personal information. Mark skipped cases explicitly with reason. Owner approval of reference screens is a gate, not implied by automated tests.
