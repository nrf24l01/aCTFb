# Scoreboard — rCTF-inspired design

Primary reference: https://github.com/otter-sec/rctf and https://rctf.osec.io/ . CTFd is a secondary functional reference. Reuse interaction ideas, not branding or source code. Inspect actual reference UI and repository at implementation time; do not assume parity with any rCTF release.

## Core hierarchy

Scoreboard is a dedicated wide screen inside board context, not a small card on the module page. Rank/participant/score are always easy to scan. Board or module filter only when scope is authorized. User can search participant name, identify own row, inspect solve matrix and (when actual time series exists) score evolution. Team and individual participants share one table abstraction with correct subject type, not a UI inference from username.

```text
Scoreboard                                  [Board / Module ▾] [Search]
[Actual score progression over time; omit if unavailable]
Rank | Participant      | Score | Solved | Trend | SQLi 1 SQLi 2 SSTI XSS ...
  1  | Kernel Panic     | 1500  |   8    |  ─╮   |   ✓      ✓     ✓    –
  2  | Null Pointer     | 1250  |   6    |  ─╮   |   ✓      –     ✓    ✓
  3  | Your team        | 1100  |   5    |  ─╮   |   –      ✓     ✓    –
```

Illustrative data only. Score, rank, solves, time, first blood, rank delta, trend and per-task states must be derived from approved API data, never randomly generated or inferred from missing cells. If API only provides ranking, deliver ranking first without misleading placeholders and mark extensions as blocked/partial in implementation plan.

## Ranking (P0)

Server canonical ranking, tie-break, score semantics and visibility remain authoritative. Display actual rank (not array index), participant/team name, score (right-aligned tabular), solved count if available. Highlight own row using semantic token and textual/accessible marker. Search should preserve actual ranks. Paginate/virtualize only if appropriate to data and accessibility; do not silently rank partial results locally. A separate own place summary is useful if user's row not loaded. Board/module selection updates URL or state consistently, resets pagination where appropriate and cancels stale requests.

## Matrix (P0 target; contract gate)

Participant rows × authorized visible tasks, grouped by module/category headers when supported. Sticky rank/name/score columns and task-header row; horizontal scroll is contained within matrix with clear affordance, left columns do not consume entire mobile viewport. Optional compact mode and task tooltip/focus popover with full title, points, category, actual status and allowed time. Use icons/text/shape in addition to color. Distinguish solved, unsolved, pending (if visible), unknown/unavailable and hidden. A missing value is not unsolved. Sorting by task is secondary and must not relabel canonical rank. Keep matrix aligned when scrolled vertically/horizontally. For high volume, virtualize rows and, only if measured necessary, columns with accessible fallback/pagination. Never reconstruct other participants' results by querying private submissions.

## Score history and sparklines (P1; contract gate)

Time series of actual score changes; step line for discrete score events, appropriate timezone, accessible legend, tooltip with time and score. Handle zero scores, same timestamp, corrections, decreases and gaps honestly. Keep axes readable and chart optional/collapsible if ranking is primary. Distinct theme-aware series, no unnecessary animation; allow highlighting participant. Do not extrapolate between unknown snapshots or imply real-time if only periodic polling. Trend sparklines use comparable time windows or explicit axes/labels. Chart library choice after dependency review; avoid large library solely for decorative sparkline.

## Updates and permissions

Prefer current shared query/refetch behavior first. Use polling with sensible interval/backoff and tab visibility handling only when needed; SSE/WS requires real contract. Preserve scroll, selection and focus on update. Last-updated timestamp is actual successful fetch. Freeze/reveal, first blood, live status and rank changes only if domain policy supports them. Respect `RATING_HIDDEN` and all board scope rules. Never request or expose matrix/history beyond permissions; instructor/staff-only review must not be shared with participant cache. Hidden scoreboard: render honest denied/hidden state, not zero scores. Clear private data on account/permission changes.

## Extended modes

- P1: module-specific scores, if backend provides canonical module scoring; do not sum visible partial tasks to fabricate official rank.
- P1: first blood/rank delta/sparklines, only after semantics and visibility established.
- P2: projector presentation mode: readable at distance, 24–32px key values, no controls except explicit exit, respects privacy/freeze. No fake live indicators.

## Required tests

Real board with individual and team ranking where supported; own row outside first page; ties; hidden rating 403; missing optional fields; pending review; zero entries; 100+ participants and 100+ tasks in synthetic layout/performance fixtures; 390px local matrix scroll; keyboard access; theme swap; network interruption and recovery; verify no hidden participant/task history in responses/UI caches. Fixtures validate presentation, not existence of API capability.
