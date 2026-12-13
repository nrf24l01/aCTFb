package boards

import (
	"context"
	"errors"

	"github.com/google/uuid"

	"github.com/nrf24l01/actfb/internal/authorization"
)

// ScoreboardMatrixQuery is the bounded matrix page request. Both axes are
// paginated: rows (limit/offset) and columns (columnLimit/columnOffset).
type ScoreboardMatrixQuery struct {
	Limit        int
	Offset       int
	ColumnLimit  int
	ColumnOffset int
}

// Matrix page bounds. Rows keep the shared 50/100 list convention; columns are
// wider because one task is one column, and capped at 150 so a large board can
// never request an unbounded payload.
const (
	defaultScoreboardMatrixColumnLimit = 150
	maxScoreboardMatrixColumnLimit     = 150
)

// GetScoreboardMatrix returns the additive, bounded matrix projection of the
// canonical merged scoreboard.
//
// Rows and their score/place are the exact canonical board totals: accepted
// scores plus score adjustments plus read-only external awards, ordered and
// placed by the same merged scoreboard as GET /scoreboard. A row score is never
// recomputed from the returned visible cells.
//
// The column set is restricted to the modules/tasks the caller can read right
// now as a participant (live board participation, access group, module audience,
// ACTIVE availability and visible tasks). A caller without live participant
// eligibility — never joined, revoked group/audience, or a staff management
// preview — keeps the canonical public ranking but receives no columns and no
// cells, so module/task metadata never leaks through the ranking read.
//
// historyAvailable is false: this store cannot reconstruct historical scores,
// and the endpoint never fabricates first blood or event timestamps.
func (s *Service) GetScoreboardMatrix(
	ctx context.Context,
	principal authorization.Principal,
	boardID uuid.UUID,
	query ScoreboardMatrixQuery,
) (*ScoreboardMatrix, error) {
	ctx, cancel := s.operationContext(ctx)
	defer cancel()
	if err := s.ready(); err != nil {
		return nil, err
	}
	board, err := s.store.GetBoard(ctx, boardID)
	if err != nil {
		return nil, err
	}
	if err := s.requireBoardRead(ctx, principal, boardID); err != nil {
		return nil, err
	}
	if board.RatingVisibility == RatingHidden {
		return nil, ErrRatingHidden
	}
	query.Limit, query.Offset = normalizePage(query.Limit, query.Offset)
	query.ColumnLimit, query.ColumnOffset = normalizeMatrixColumns(query.ColumnLimit, query.ColumnOffset)

	items, err := s.mergedScoreboard(ctx, boardID)
	if err != nil {
		return nil, err
	}
	total := len(items)
	start, end := pageBounds(total, query.Limit, query.Offset)
	rows := items[start:end]

	columns, columnsTotal, err := s.scoreboardMatrixColumns(ctx, board, principal, query.ColumnLimit, query.ColumnOffset)
	if err != nil {
		return nil, err
	}
	cells, firstBloodMarks, err := s.scoreboardMatrixCells(ctx, boardID, rows, columns)
	if err != nil {
		return nil, err
	}

	result := &ScoreboardMatrix{
		BoardID:      boardID,
		UpdatedAt:    s.clock.Now(),
		Limit:        query.Limit,
		Offset:       query.Offset,
		Total:        total,
		ColumnLimit:  query.ColumnLimit,
		ColumnOffset: query.ColumnOffset,
		ColumnsTotal: columnsTotal,
		Columns:      columns,
		Items:        make([]ScoreboardMatrixRow, 0, len(rows)),
	}
	for index := range rows {
		item := rows[index]
		result.Items = append(result.Items, ScoreboardMatrixRow{
			Place:           item.Place,
			Subject:         item.Subject,
			Name:            item.Name,
			Score:           item.Score,
			FirstBloodCount: item.FirstBloodCount,
			Cells:           cells[subjectKey(item.Subject)],
			FirstBloodCells: firstBloodMarks[subjectKey(item.Subject)],
		})
	}
	// solvedCount counts only the returned visible columns, so it is computed
	// after the sparse cells are attached and never claims a board-wide total.
	for index := range result.Items {
		result.Items[index].SolvedCount = len(result.Items[index].Cells)
	}
	return result, nil
}

// scoreboardMatrixColumns resolves the caller's live participant-readable
// module set and returns one page of its visible task columns. It deliberately
// never consults staff management scope: a preview must not widen the matrix
// beyond what a participant could read.
func (s *Service) scoreboardMatrixColumns(
	ctx context.Context,
	board *Board,
	principal authorization.Principal,
	limit, offset int,
) ([]ScoreboardColumn, int, error) {
	eligible, err := s.boardParticipantEligible(ctx, principal, board.ID)
	if err != nil {
		return nil, 0, err
	}
	if !eligible {
		return []ScoreboardColumn{}, 0, nil
	}
	subject, err := s.store.ResolveSubject(ctx, board.ID, principal.UserID)
	if err != nil {
		// A joined team-board participant without a team has no readable task
		// columns yet (the existing participant reads have the same law). The
		// ranking stays readable; the column set is honestly empty.
		if errors.Is(err, ErrTeamRequired) {
			return []ScoreboardColumn{}, 0, nil
		}
		return nil, 0, err
	}
	audiences, err := s.store.ListMyAudiences(ctx, board.ID, subject)
	if err != nil {
		return nil, 0, err
	}
	modules, err := s.store.BoardModules(ctx, board.ID)
	if err != nil {
		return nil, 0, err
	}
	ids := boardTaskProgressModules(board, modules, audiences, s.clock.Now())
	return s.store.ScoreboardMatrixColumns(ctx, board.ID, ids, limit, offset)
}

// scoreboardMatrixCells batches the accepted cells for exactly the returned row
// page and returned column page. It is one store query, never one per subject or
// per cell, and it queries accepted cells rather than submission bodies. The
// First Blood mark rides along on the same row map.
func (s *Service) scoreboardMatrixCells(
	ctx context.Context,
	boardID uuid.UUID,
	rows []ScoreboardItem,
	columns []ScoreboardColumn,
) (map[string]map[uuid.UUID]int, map[string]map[uuid.UUID]bool, error) {
	cells := make(map[string]map[uuid.UUID]int, len(rows))
	firstBlood := make(map[string]map[uuid.UUID]bool, len(rows))
	if len(rows) == 0 || len(columns) == 0 {
		return cells, firstBlood, nil
	}
	subjects := make([]ScoreSubject, 0, len(rows))
	taskIDs := make([]uuid.UUID, 0, len(columns))
	for _, row := range rows {
		subjects = append(subjects, row.Subject)
	}
	for _, column := range columns {
		taskIDs = append(taskIDs, column.TaskID)
	}
	accepted, err := s.store.ScoreboardMatrixCells(ctx, boardID, subjects, taskIDs)
	if err != nil {
		return nil, nil, err
	}
	for _, cell := range accepted {
		key := subjectKey(cell.Subject)
		if cells[key] == nil {
			cells[key] = make(map[uuid.UUID]int)
		}
		if firstBlood[key] == nil {
			firstBlood[key] = make(map[uuid.UUID]bool)
		}
		cells[key][cell.TaskID] = cell.AwardedPoints
		if cell.FirstBlood {
			firstBlood[key][cell.TaskID] = true
		}
	}
	return cells, firstBlood, nil
}

// normalizeMatrixColumns applies the matrix column defaults and bounds for
// non-HTTP callers. HTTP validates and rejects out-of-range values before this.
func normalizeMatrixColumns(limit, offset int) (int, int) {
	if limit <= 0 {
		limit = defaultScoreboardMatrixColumnLimit
	}
	if limit > maxScoreboardMatrixColumnLimit {
		limit = maxScoreboardMatrixColumnLimit
	}
	if offset < 0 {
		offset = 0
	}
	return limit, offset
}

// pageBounds clamps one page window to the available rows.
func pageBounds(total, limit, offset int) (int, int) {
	if offset > total {
		offset = total
	}
	end := offset + limit
	if end > total {
		end = total
	}
	return offset, end
}

func subjectKey(subject ScoreSubject) string {
	return subject.Type + ":" + subject.ID.String()
}
