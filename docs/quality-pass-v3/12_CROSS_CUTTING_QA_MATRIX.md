# 12 — Cross-cutting quality gates and evidence matrix

This extends 07, not a replacement for the existing screen register. New requirements apply from the first vertical slice; do not defer error handling or authorization until polish. This is a specification, not a claim that the current application has defects in every row. Use the actual repository, test fixtures and supported contracts. The report must separate observed baseline defect, verified existing behavior, new requirement, regression, blocker and unverified case.

## Q01 — Component specimen and design review

Build a development/test-only specimen using production components, not a parallel mock design. Show both themes, 320/768/1440, light/dark OS preference as applicable, focus-visible/hover/pressed/disabled/loading, success/warning/info/error tokens and actual contrast combinations. Include Button, Input, Select, Textarea, Checkbox, Menu, Dialog, Tabs, Alert, Toast, Skeleton, ErrorState, EmptyState, ChallengeTile, SubmissionVerdict, StudioRow, MatrixCell, Markdown, file item and dirty editor. Real backend not necessary for isolated primitive specimens; clearly label them. Do not ship public demo routes or expose privileged data for screenshots. Show longer copy and no icons-only ambiguity. Inspect image at native viewport plus actual interaction; reject regressions even if screenshot diff passes. Compare reference screens against stated owner goals and source CTFd/rCTF patterns, not pixel copying.

## Q02 — Mandatory interaction journeys

| ID | Scenario | Evidence / assertion |
|---|---|---|
| Q01 | Regular student returns to last module | real access, resume valid, quick fallback on deleted/revoked target |
| Q02 | 80 and 150 tasks, category jump/search | compact header, anchors not filters, stable scroll, long title, no blank filtered state |
| Q03 | Open FLAG modal, close, Back/Forward, refresh | no grid reflow, URL, focus, Escape, no clipped controls |
| Q04 | Open canonical task in new tab, accept | authoritative verdict, original module updates, no duplicate composer or submission |
| Q05 | Incorrect flag and accepted flag | inline verdict, correct score, input not lost on network failure, no toast duplication |
| Q06 | Server applied write but response lost | reconcile outcome, no blind replay or double award |
| Q07 | Manual report and files | dirty handling, upload progress honest, submit/pending/rejected/accepted where allowed |
| Q08 | Session expires during work | single-flight refresh, terminal safe reauth, no secret persistence, no cross-account content |
| Q09 | Permission changes while task open | protected cached content removed, correct local/route state, no hidden data |
| Q10 | Offline and reconnect with stale score | preserve permitted data, timestamp, no fake live, bounded retry |
| Q11 | Slow initial fetch and empty results | skeleton vs empty vs error, no stale other-module flash |
| Q12 | Studio with 80/150 rows | 10 visible ordinary rows at 1440, phone list, row menus, keyboard |
| Q13 | Edit task and save failure/conflict | dirty remains, actual version where supported, no hidden overwrite |
| Q14 | Two organizers reviewing same answer | canonical outcome, no double score, evidence visible |
| Q15 | Publish/unpublish/delete/leave | target and known consequence, safe cancel, real state update, focus restoration |
| Q16 | Scoreboard, hidden and team scopes | actual matrix/rank, server-side visibility, authorized history only |
| Q17 | Markdown stress content and attachments | no unsafe rendering, no global overflow, copy/download truthful |
| Q18 | Invalid form, multiple errors across tabs | inline + linked summary, first invalid focus, no duplicate toast |
| Q19 | 429, 5xx, 403, 404, malformed response | approved copy, local/global scope appropriate, Retry-After only if valid |
| Q20 | Runtime/A-D/Pentest and plugin lifecycle | real supported fixture or explicit unverified; no generic fake success |
| Q21 | Theme switch + refresh + initial load | Industrial and Graphite complete semantic roles, no flash/layout change |
| Q22 | 320, 390, 768, 1024, 1440, 4K + 200% zoom | readable content, usable menu/modal/form, contained 2D scroll only |
| Q23 | Keyboard, screen reader smoke, IME | no focus loss/trap, one feedback announcement, no IME accidental submit |
| Q24 | Scheduled/ended board, timezone/DST | true server policy, no client access decisions, accurate copy |
| Q25 | Large fixture and repeated navigation | actual request counts, latency/render measurements, no runaway polling/listeners |

Use real backend for business behavior. Use documented fault injection for transport/response errors, clearly mark injected scenario. Never use stubbed accepted verdict, fabricated scoreboard or fabricated permissions as evidence of integration working. For each journey record pass/fail/blocked/not applicable/unverified, exact steps, assertions, screenshots/video/trace path when useful, fixture, commit, theme, viewport and test command. An unavailable fixture is not a pass. Do not claim every screenshot reviewed if only contact sheets sampled.

## Q03 — Stage gates

P0.0: inventory existing error/client/session/draft/router/notification primitives and state semantics; map actual error codes and supported mutation safety. P0.1: primitives and specimen with error/feedback/async states; shared normalized boundary and accessible announcements. P0.2: module/modal real FLAG path including Q01–06, Q08–11, Q17–19 (relevant task fields), Q21–23. P0.3: Studio Q12–15 plus validation/dirty/permission states. P1: scoreboard and catalog with Q16, resume, real stale/failure paths and schedule. P2: remaining formats, forms, admin and all edge cases; Q20/Q24/Q25 and regression suite. Implement independent work even if one API extension blocked, but don't declare reference slice complete with failed mandatory gates. Security/privacy and destructive-operation correctness always P0 irrespective of screen priority. Do not force unsupported optional features into P0: drafts across devices, shortcuts, autosave, undo, websocket, translation migration, new chart library or theme editor are not requirements without real need/contract.

## Q04 — Report additions

`REDESIGN_V3_REPORT.md` supersedes V2 report name for this pass; preserve any existing V2 report as baseline. Include original V/U/A/S and screen register, new E/L/C/O IDs, Q journey table, before/after, measured gates, exact commands and failures, implementation/dependency decisions, known limitations and API/security migration details. Link evidence files rather than embedding secrets, flags, credentials, personal reports or production user data. Use synthetic disposable accounts/tasks and redact sensitive fields. Do not report synthetic fault injection as production incident. Note which screens and states were not tested. Record actual performance environment; don't set arbitrary latency claims as pass. Capture honest failures as well as successes. Deliver new screenshot ZIP, no claims of owner approval or WCAG certification.
