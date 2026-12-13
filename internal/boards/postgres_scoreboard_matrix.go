package boards

import (
	"context"
	"fmt"

	"github.com/google/uuid"
)

// ScoreboardMatrixColumns pages the visible task columns of the caller's
// participant-readable modules. Ordering follows the persisted module sort then
// the persisted task creation order, exactly like the participant module/task
// reads, so a column page stays stable across requests and pages.
func (s *PostgresStore) ScoreboardMatrixColumns(
	ctx context.Context,
	boardID uuid.UUID,
	moduleIDs []uuid.UUID,
	limit, offset int,
) ([]ScoreboardColumn, int, error) {
	columns := make([]ScoreboardColumn, 0, limit)
	if len(moduleIDs) == 0 {
		return columns, 0, nil
	}
	p, err := s.pool()
	if err != nil {
		return nil, 0, err
	}
	const filter = `t.board_id=$1 AND t.module_id = ANY($2::uuid[]) AND t.visible = TRUE`
	var total int
	if err := p.pool.QueryRow(ctx,
		`SELECT count(*) FROM tasks t WHERE `+filter, boardID, moduleIDs).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("count scoreboard matrix columns: %w", err)
	}
	if total == 0 {
		return columns, 0, nil
	}
	rows, err := p.pool.Query(ctx, `
		SELECT t.id, t.module_id, m.name, t.category, t.title, t.points
		FROM tasks t JOIN modules m ON m.board_id=t.board_id AND m.id=t.module_id
		WHERE `+filter+`
		ORDER BY m.sort_order ASC, m.id ASC, t.created_at ASC, t.id ASC
		LIMIT $3 OFFSET $4`, boardID, moduleIDs, limit, offset)
	if err != nil {
		return nil, 0, fmt.Errorf("list scoreboard matrix columns: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var column ScoreboardColumn
		if err := rows.Scan(&column.TaskID, &column.ModuleID, &column.ModuleName,
			&column.Category, &column.Title, &column.Points); err != nil {
			return nil, 0, fmt.Errorf("scan scoreboard matrix column: %w", err)
		}
		columns = append(columns, column)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate scoreboard matrix columns: %w", err)
	}
	return columns, total, nil
}

// ScoreboardMatrixCells returns the accepted cells for one row page and one
// returned column page. The subject pairs and task IDs are bound as arrays so a
// page costs one query, never one query per cell or per subject. A subject with
// no accepted submission for a returned task simply has no row here.
func (s *PostgresStore) ScoreboardMatrixCells(
	ctx context.Context,
	boardID uuid.UUID,
	subjects []ScoreSubject,
	taskIDs []uuid.UUID,
) ([]ScoreboardCell, error) {
	cells := make([]ScoreboardCell, 0)
	if len(subjects) == 0 || len(taskIDs) == 0 {
		return cells, nil
	}
	subjectTypes := make([]string, 0, len(subjects))
	subjectIDs := make([]uuid.UUID, 0, len(subjects))
	for _, subject := range subjects {
		if subject.ID == uuid.Nil || (subject.Type != SubjectTypeUser && subject.Type != SubjectTypeTeam) {
			return nil, fmt.Errorf("scoreboard matrix cells: invalid subject")
		}
		subjectTypes = append(subjectTypes, subject.Type)
		subjectIDs = append(subjectIDs, subject.ID)
	}
	p, err := s.pool()
	if err != nil {
		return nil, err
	}
	rows, err := p.pool.Query(ctx, `
		SELECT s.subject_type, s.subject_id, s.task_id, COALESCE(SUM(s.score_awarded),0)::bigint,
			bool_or(tfb.submission_id IS NOT NULL)
		FROM submissions s
		LEFT JOIN task_first_blood tfb ON tfb.task_id = s.task_id
			AND tfb.subject_type = s.subject_type AND tfb.subject_id = s.subject_id
		WHERE s.board_id=$1 AND s.status='ACCEPTED'
		  AND s.task_id = ANY($4::uuid[])
		  AND (s.subject_type, s.subject_id) IN (
			SELECT * FROM unnest($2::text[], $3::uuid[])
		  )
		GROUP BY s.subject_type, s.subject_id, s.task_id`,
		boardID, subjectTypes, subjectIDs, taskIDs)
	if err != nil {
		return nil, fmt.Errorf("list scoreboard matrix cells: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var cell ScoreboardCell
		var awarded int64
		if err := rows.Scan(&cell.Subject.Type, &cell.Subject.ID, &cell.TaskID, &awarded, &cell.FirstBlood); err != nil {
			return nil, fmt.Errorf("scan scoreboard matrix cell: %w", err)
		}
		cell.AwardedPoints = int(awarded)
		cells = append(cells, cell)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate scoreboard matrix cells: %w", err)
	}
	return cells, nil
}
