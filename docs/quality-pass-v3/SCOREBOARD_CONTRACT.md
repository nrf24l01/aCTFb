# Scoreboard matrix — additive backend contract (P1)

Status: **implemented backend slice; independent review required**. This document is the authoritative
description of the additive matrix contract approved for the P1 scoreboard slice. The matrix UI, history
chart and participant catalog work are separate frontend slices and are not covered here.

Base: `0ce4a05` plus the current P0 workers. Source of truth for the wire contract remains
`docs/swagger.yaml`; the Go domain/service/store code in `internal/boards` is the implementation, and
`internal/generated/openapi/models` is generated from the spec with the pinned `v0.36.7` generator.

## Endpoint

```
GET /api/v2/boards/{boardUuid}/scoreboard/matrix
```

| Query | Default | Bounds | Rejection |
|---|---|---|---|
| `limit` (ranking rows) | 50 | 1..100 | `422 VALIDATION_FAILED`, `query.limit` |
| `offset` | 0 | >= 0 | `422 VALIDATION_FAILED`, `query.offset` |
| `columnLimit` (task columns) | 150 | 1..150 | `422 VALIDATION_FAILED`, `query.columnLimit` |
| `columnOffset` | 0 | >= 0 | `422 VALIDATION_FAILED`, `query.columnOffset` |

Rows and columns are paginated independently. Row bounds reuse the existing list convention
(`queryLimitOffset`); column bounds are wider because one task is one column, and are capped at 150 so a
large board never produces an unbounded payload.

Responses: `200` matrix, `401 UNAUTHORIZED`, `403 RATING_HIDDEN | BOARD_ACCESS_DENIED`,
`404 BOARD_NOT_FOUND`, `422 VALIDATION_FAILED`, `500 INTERNAL_ERROR`. These are the existing scoreboard
gates; the matrix adds no new error code.

## Response

```
ScoreboardMatrixResponse {
  boardUuid, updatedAt,
  limit, offset, total,
  columnLimit, columnOffset, columnsTotal,
  columns: [{ taskUuid, moduleUuid, moduleName, category, title, points }],
  items:   [{ place, subject: { type, uuid, name }, score, solvedCount,
              cells: [{ taskUuid, awardedPoints }] }],
  scoreSemantics:   "BOARD_TOTAL",
  solvedCountScope: "VISIBLE_COLUMNS",
  historyAvailable: false
}
```

Semantics, each pinned by a test:

- **Row `score`/`place`** are the exact canonical merged scoreboard (`Service.mergedScoreboard`): accepted
  submissions plus `score.adjustment` audit deltas plus read-only external awards, ordered and placed by
  the same code as `GET /scoreboard`. They are never recomputed from the returned cells.
- **`columns`** are the visible tasks of the modules the caller can read *right now as a participant*:
  joined board participation with a live access-group check, module audience membership, `enabled`,
  `TASKS`/`EXTENSION` type, ACTIVE effective status (board window + module window), and `visible = TRUE`
  tasks. The column set is `boardTaskProgressModules` (the same gate as the student progress summary).
- **`points`** is the current task display value. **`awardedPoints`** is the frozen accepted score stored on
  the accepted submission, so the two legitimately differ (for example a manual acceptance or a later
  adjusted award).
- **`cells` are sparse**: a returned row carries a cell only for a returned column the subject actually
  solved. Absence means "not solved for this returned column" and is unambiguous because the column list is
  explicit.
- **`solvedCount`** counts only the returned visible columns for that subject (`VISIBLE_COLUMNS`). It is not
  a board-wide solved total, and it shrinks correctly when the column page moves.
- **`total`/`columnsTotal`** are the pre-page totals for the ranking and the participant-readable columns.
- **`updatedAt`** is the observation time of the snapshot, not an event timestamp.
- **`historyAvailable: false`** is honest: the store cannot reconstruct historical scores, first blood or
  per-task timestamps from real events, so the endpoint never fabricates them.

Module-level ranking is deliberately absent in v1: external awards carry no module attribution, so a
module-scoped score would be a fabricated number. No module query parameter is accepted.

## Access and visibility matrix

| Caller | Ranking rows | Columns / cells | Notes |
|---|---|---|---|
| Joined participant with live access group | yes | modules passing the participant gate | full matrix |
| Joined participant, audience removed for a module | yes | that module's columns/cells disappear immediately | canonical score keeps the frozen award |
| Joined participant, access group revoked (also scoped staff) | yes (preview) | **none** | staff scope never manufactures participant eligibility |
| Never joined, private board | `403 BOARD_ACCESS_DENIED` | — | no metadata oracle |
| Never joined, PUBLIC active board | yes (canonical ranking) | **none** | ranking is the existing public law |
| Staff management preview (board/module scoped) | yes | **none** | preview is never widened to hidden tasks or sibling modules |
| Rating `HIDDEN` board | `403 RATING_HIDDEN` | — | unchanged scoreboard gate |
| Joined team-board participant without a team | yes | **none** | no subject, so no participant-readable columns |

The matrix never returns flags, answers, submission bodies, emails, private team identifiers, module/task
metadata for unreadable scope, or hidden tasks. Cells are read from accepted submissions only; submission
bodies are never queried.

## Store and query design

Two additive `Store` methods (implemented by `PostgresStore`; no fake store implementations exist, so the
existing store contract is extended directly):

- `ScoreboardMatrixColumns(boardID, moduleIDs, limit, offset)` — one `count(*)` plus one page query over
  `tasks JOIN modules`, ordered by `modules.sort_order, modules.id, tasks.created_at, tasks.id`. The caller
  passes only service-qualified module IDs, so participation/audience policy is not duplicated in SQL.
- `ScoreboardMatrixCells(boardID, subjects, taskIDs)` — one batched query over `submissions` filtered to
  `status = 'ACCEPTED'`, the returned task IDs and the returned `(subject_type, subject_id)` pairs bound as
  arrays, grouped per subject/task. No per-subject or per-cell query.

The matrix-specific reads are one column count, one column-page query and one batched cell query.
These are in addition to the canonical scoreboard and live board/participant/audience/module authorization
reads (and any configured external score source). Query count does not grow per cell or per subject;
the complete request is not claimed to be only three queries. Response size is bounded by
`limit x columnLimit` cells (50 x 150 by default).

## Measured performance

Isolated schema, local PostgreSQL 18 (docker), disposable fixture, this workstation:

| Fixture | Command | Result |
|---|---|---|
| 100 subjects x 150 tasks (30 accepted cells each) | `go test ./internal/boards/ -run '^$' -bench BenchmarkScoreboardMatrix100x150 -benchtime=10x` | **32.2 ms/op** (10 iterations) |
| 500 subjects x 150 tasks (30 accepted cells each) | `go test ./internal/boards/ -run '^$' -bench BenchmarkScoreboardMatrix500x150 -benchtime=10x` | **56.8 ms/op** (10 iterations) |

These are read-path timings for the default page (50 rows x 150 columns) including the canonical scoreboard
load over all subjects. Response bytes and browser rendering were not measured in this backend slice.

## Tests (real PostgreSQL unless noted)

- `internal/boards/service_scoreboard_matrix_pg_test.go`
  - individual board, 2 users: wrong-then-accepted, duplicate accepted rejected by the unique index, frozen
    manual award (40) versus current display points (100), hidden task excluded, column order equal to the
    participant task order, row score/place equal to the canonical scoreboard;
  - adjustments and ties: equal canonical scores share place 1, an adjustment moves both place and score
    while the cell keeps the frozen award;
  - team board, 2 teams: TEAM rows/cells, independent teams;
  - access scope: audience revocation removes a column and its cell, access-group revocation leaves a staff
    preview with no columns/cells, unjoined private denial, unjoined PUBLIC ranking without columns,
    `RATING_HIDDEN` denial;
  - empty board, both pagination axes, out-of-range pages clamped, cells never outside the returned columns;
  - benchmarks above.
- `internal/boards/http/scoreboard_matrix_http_test.go` — real routes and generated models: default and
  explicit pagination echo, sparse cell shape, `BOARD_TOTAL`/`VISIBLE_COLUMNS`/`historyAvailable`, expanded
  Swagger schema validation of the payload, 401/403 gates, `RATING_HIDDEN`, staff preview with no
  columns/cells and no module/task metadata, and the six out-of-range 422 cases.
- `internal/boards/http/handler_test.go` — route count updated to 83.

## Remaining gaps

- History/step chart, first blood and rank deltas remain unavailable: no reconstructible event history.
- Module-level ranking and per-module scores need external award attribution, which does not exist.
- Freeze policy: no freeze state exists in the current model; nothing is invented.
- The matrix UI (frozen columns, sticky header, mobile ranking fallback, own-row highlight) is a separate
  frontend slice.
