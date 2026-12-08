# P1 reference screens — review pending

This is implementation evidence, **not owner visual approval**. No P2–P5 restyle is authorized
by the passing checks. Base checkout: `48189aab1abb99322cae7fc5e49ad842c918101d`; captures
show the working-tree patch, not that unchanged commit's original UI.

Latest density iteration is `artifacts/redesign-density/`: fluid module canvas with
6/8/10 columns at 1440/1920/2560 when enough real tasks exist; the reference fixture contains
60 FLAG tasks across six categories. The owner preview contains 80 across eight categories.
Earlier owner-feedback corrections are captured in `artifacts/redesign-responsive-fix/`:
stable task-loading geometry plus category rows without empty reserved tracks. These sets add
`module-1920-industrial.png` and `module-2560-industrial.png` to the earlier viewport matrix
(20 captures total). Original P1 and blink-fix sets remain historical evidence, not the latest target.

## What to inspect

`artifacts/redesign-p1/` contains real Chromium captures against a disposable PostgreSQL 18
database and the real Go backend/Vite app. No response substitution or production mock data.
`captures.json` records route, participant role, viewport, theme, fixture board and base revision.
The fixture has 40 real FLAG tasks across eight categories, short prose, a long Cyrillic title,
14-section long Markdown, and a separate native MANUAL module for a genuine pending review.

| Baseline screen IDs | Reference evidence |
|---|---|
| D student 03–05 module/filter | `module-{1440,1024,390,320}-industrial.png`; search exercised before task selection |
| D student 08 unsolved FLAG | `flag-short-{1440,1024,390,320}-industrial.png` |
| D student 09–11 accepted/rejected/solved | `flag-accepted-1440-industrial.png`, `flag-rejected-1440-industrial.png`; solved direct navigation exercised |
| Long task / Cyrillic / reading width | `flag-long-{1440,1024,390,320}-industrial.png`, `flag-expanded-1440-industrial.png` |
| D student 13 pending manual | `manual-pending-390-industrial.png` (existing composer/history, not P2 manual redesign approval) |
| Missing task | `task-not-found-390-industrial.png` (real backend 404) |
| Alternate complete theme | `module-alternate-1440-graphite.png` |
| M student 04–05 module/task | corresponding 390/320 module/short/long references above |

Other original screen groups are intentionally not migrated in this reference slice. Supplied before
screens remain in `artifacts/ui-screenshots-2026-12-07/`; they are owner-provided historical evidence,
not newly captured against this checkout. Auth, Studio, administration, scoreboard matrix/history,
files/runtime and plugin screen redesigns remain subsequent gated slices.

## Split versus the CTFd modal pattern

Reference inspected: CTFd core `templates/challenge.html`, fetched from
`https://raw.githubusercontent.com/CTFd/CTFd/master/CTFd/themes/core/templates/challenge.html`
on this run. It uses modal content/body, a dismiss control, challenge/submission tabs, description,
files, input/submit and inline verdict. Its submitted-value reveal behavior is **not** imported:
aCTFb answers remain write-only and its safe reader/client remain authoritative.

| Task | Split reference observed | CTFd-style modal tradeoff |
|---|---|---|
| Short FLAG | description, composer and history fit in the wide pane; selected tile/filter remain visible; no focus trap | compact focused submission and familiar dismiss behavior, but category navigation is obscured while open |
| Long Markdown | independent wide-pane scrolling and explicit expand; 1024/390/320 become a full readable page | modal requires long nested reading/scrolling, or expansion that becomes effectively a page; context is behind the dialog |
| Repeated solving | URL selection, close focus restoration, unchanged search and canonical progress update tested | modal must additionally coordinate focus trap, dismissal, deep links and list context; feasible but not automatically better |

Engineering recommendation: retain the split **as a reference only** at 1200px and up, full-page below.
Do not propagate it into other workflows before owner review. No competing modal implementation or
modal usability trial was shipped; this is a source-pattern comparison against observed real short/long
screens, not a measured user preference. Owner may still choose the modal.

## Actual checks / limitations

- Wrong FLAG then correct FLAG, server-owned history and +50 points, canonical board score,
  tile/progress refetch, closing focus restoration, preserved search, Back/Forward, direct reload:
  real browser assertions.
- Scroll context also has deterministic real-browser coverage: a 300ms task GET delay (actual response,
  no mock payload) and selected-tile viewport assertion after the narrower grid reflows; close restores
  the pre-open grid offset. Post-submit atomic refresh keeps the grid mounted. A typed answer is
  discarded on a task URL switch. Mobile Scoreboard is reachable through the authorized context menu.
- Pending review uses the actual server `PENDING_REVIEW` state (UI label “Needs review”).
- All captured widths assert no document horizontal overflow. Code/history tables may scroll locally.
- Both themes' computed CSS foreground/surface pairs were checked in Chromium:
  Industrial ordinary/muted/card/primary/status pairs minimum **6.57:1**; Graphite minimum **7.51:1**.
  Exact ratios are in `captures.json`. This is not a full WCAG certification.
- Keyboard focus restoration is asserted; full keyboard-only assistive-technology audit, touch-keyboard
  behavior, two-hour user trial and performance profiling are not claimed.
- Network retry/idempotency and server policy bounds retain the existing component regression suite.
  This run does not claim a new real-browser offline/rate-limit/access-revocation trial.
- Theme preference IDs are validated; Graphite is a fixture, not a newly approved public theme picker.
- Search is explicitly over loaded authorized titles/categories. The API has completion/paging, not
  participant free-text search. Additional pages are labeled and available via Load more.
- API fixture setup initially revealed two incorrect test assumptions: newly created TASKS modules
  require one native task type (MANUAL was moved to a separate module), and synchronous manual submission
  returns 200/PENDING_REVIEW here. The test now verifies the real verdict instead of inventing 202.
- Existing legacy desktop geometry/syntax-palette browser snapshots have not been blanket-updated.
  Their old sidebar/palette assertions are not redesign acceptance. The new reference browser spec is
  additive; broader P2/P5 browser regression migration remains a follow-up gate.
- Native MANUAL/INSTANCE/other tasks retain the full reader; resolved embedded content requires the
  authorized FLAG task read. After the blink follow-up, the same-scope authorized FLAG list projection
  may reserve the empty loading pane without enabling content or participation actions.
  The independent navigation/lifecycle review approved the original format gate and
  the demonstrated reflow/scroll correction. That engineering approval is not visual approval.

## Next owner decision

Review the Industrial grid, short task, long task, narrow screens and alternate fixture.
Approve or revise the split/full-page reference and visual tokens before the next screen family.
