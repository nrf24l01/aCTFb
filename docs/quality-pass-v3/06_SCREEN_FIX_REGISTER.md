# 06 — Screen-by-screen fix register

Use this as the traceability checklist. Each row requires before/after evidence and a status (pass / fail / blocked / not applicable, with rationale). Filenames correspond to the latest screenshot archive, not necessarily route names. Full-page variants share the same requirements. Shared fixes V/U/A/S and responsive requirements apply everywhere. Do not mark missing states accepted.

| Screen | Required corrections | Priority |
|---|---|---|
| public/01-home | product identity, concise purpose, one obvious sign in/browse action, no fake marketing metrics, no admin shell | P2 |
| public/02-sign-in | readable centred form ~360–440px, label fields, visible password/errors, accessible forgot/register links, no excess chrome | P2 |
| public/03-register | show actual registration/verification policy, no deployment implementation prose, inline validation | P2 |
| public/04-reset-password | clear next step, privacy-safe neutral response, actual loading/error state | P2 |
| public/05-confirm-email-missing-token | explicit invalid/missing link message, real resend or sign-in route if available | P2 |
| public/06-not-found | useful return route, distinct 404/forbidden, no stack traces | P2 |
| participant/01-boards | My boards first, Available separate, Continue working if valid, no fake progress, join code | P1 |
| participant/02-board | modules primary, compact score/progress, leave in overflow, no joined date in headline, actual access/teams | P1 |
| participant/03-module-80-tasks | compact header, category anchors, points hierarchy, 80/150 tasks, long names, no split reflow | P0 |
| participant/04-module-search | compact toolbar, search and status composition, clear zero-results, preserve category and scroll | P0 |
| participant/05-flag-detail | modal-first, real new-tab standalone link, grid stays mounted, short composer, no duplicate breadcrumbs/enum badges/length boilerplate | P0 |
| participant/06-scoreboard | genuine matrix and scoped rank, frozen identity, own row, real history if available, privacy | P1 |
| participant/07-profile-industrial | bounded settings layout, sections Account/Security/Appearance, theme selection, actual saved/error state | P2 |
| participant/08-profile-graphite | same composition, complete token coverage, contrast, persisted choice | P2 |
| participant/09-manual-review-pending | readable evidence and status once, own feedback, no fake edit/resubmit, adequate textarea for new report | P2 |
| participant/10-navigation | account menu, board/module switchers, hide wide hamburger, no duplicated active states | P0 |
| participant/11-flag-already-solved | clear solved state, authoritative points, history compact, no unnecessary resubmit | P0 |
| organizer/01-board-catalog | dense list, user-facing access/status, title link/menu, no technical badge wall | P2 |
| organizer/02-studio | one sidebar navigation, 44–52px rows desktop, single row menu, mobile list 64–80px, search | P0 |
| organizer/03-board-editor | bounded grouped forms, save/dirty, publication separate, no enum leakage | P2 |
| organizer/04-module-editor | format explanation, real settings, bounded form, save/dirty | P2 |
| organizer/05-task-editor-visual | large writing canvas, sticky toolbar if useful, readable width, save status | P2 |
| organizer/06-task-editor-source | usable code view, round-trip, syntax support where real, preserve unsaved input | P2 |
| organizer/07-task-write-only-answers | secret never echoed, explicit add/replace, show permitted count, actual validation | P2 |
| organizer/08-staff-access | separate membership/roles/audiences, accessible mobile rows, server authorization | P2 |
| organizer/09-review-queue | compact queue, actual task/participant, status filters where supported | P2 |
| organizer/10-review-evidence | readable evidence, no UUID in main heading, clear accept/reject, remove backend idempotency prose | P2 |
| organizer/11-users | dense table or mobile list, search, one menu, privilege-safe | P2 |
| organizer/12-access-groups | members and group detail, no vertical action wall, real permissions | P2 |
| organizer/13-integrations | disabled vs forbidden vs empty vs error, real provider setup, no secret echo | P2 |
| organizer/14-templates | dense catalog, actual metadata, clear editor entry | P2 |
| organizer/15-instances-current-error | diagnose real authorization/provider failure, never disguise it as success; working fixture needed | P2 |
| organizer/16-plugins-unavailable | honest feature unavailable state, no fake controls, enabled fixture needed | P2 |
| organizer/17-site-editor | usable editor, real safe preview if supported, dirty/save state | P2 |
| organizer/18-template-editor | actual YAML editing, readable source, diagnostics if supported, safe save/apply | P2 |

## Missing states to capture additionally
Wrong flag, accepted flag and updated tile, modal opened at bottom of module, standalone task in second tab and original updated on return, browser history and mobile keyboard, long condition/code/files, short TEXT and long manual answer, pending/accepted/rejected feedback, team board/team scoreboard, hidden scoreboard and role-restricted matrix, locked/scheduled/closed board, no joined boards, deleted/revoked resume, empty module/category/search, real instance running/expired/error, ATTACK_DEFENSE/PENTEST actual format, plugin enabled if available, loading/network errors, theme initial load, keyboard focus, 768/1024 widths. Record exact reason when fixture cannot be produced. Never use a fabricated backend response as acceptance evidence.

## Copy cleanup examples
- `1–1000000 characters` -> omit by default, show meaningful actual validation on failure.
- `Acceptance is applied by the server exactly once; this panel never sends a score` -> developer documentation, not UI.
- `task <UUID>` -> authorized task title; ID copy in technical details only.
- `Legacy access` -> actual access semantics; unknown values not mislabeled.
- `Score subject` -> Participant or Team per actual scope.
- `Not Found` in integration -> distinguish actual disabled/not found/forbidden; do not assume.
- `BOARD ACTIONS` containing only Leave -> contextual menu.
- `Open`, `Unpublish`, `More` stacked -> clickable task title plus menu.
- `Expand task`, `Close task` -> explicit new-tab link with icon and close icon accessible name; no split default.

## Cross-cutting additions

Apply 08–12 to every relevant screen. Capture loading, filtered-empty, local failure, stale permitted data, validation, unknown mutation outcome, auth/revocation, dirty/conflict, confirmation, file error, keyboard and long-content states as applicable; use Q journey matrix in 12 to avoid duplicate captures. Keep actual supported fixtures and label fault injection separately.
