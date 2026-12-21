import { translate } from '@/shared/i18n'
import type { ScoreboardItem, ScoreboardMatrixRow } from '@/shared/types/api'
import type { MatrixCellIndex } from '@/features/boards/scoreboard/matrix'
import { matrixAwardedPoints } from '@/features/boards/scoreboard/matrix'

/** Same shape as `useI18n().t`. */
type Translate = (key: string, params?: Record<string, unknown>) => string

/**
 * Client-side sorting of already-authorized scoreboard data.
 *
 * Sorting only reorders the rows the caller already received. It never
 * recomputes `place` or `score`, never re-ties ranks and never touches the own
 * row's authoritative values: the server's board places stay visible and
 * unchanged, so a sorted view cannot imply a different ranking.
 *
 * Every sort is stable on the original server order, so tied rows keep the
 * server's tie order and filtering cannot reshuffle them.
 */
export type SortDirection = 'asc' | 'desc'

export type ScoreboardSort =
  | { kind: 'participant'; direction: SortDirection }
  | { kind: 'score'; direction: SortDirection }
  | { kind: 'task'; taskUuid: string; direction: SortDirection }

/** A header a reader can activate, before a direction exists. */
export interface SortTarget {
  kind: 'participant' | 'score' | 'task'
  taskUuid?: string
}

/** Ranking headers: the canonical list has no task columns. */
export type RankingSort = Exclude<ScoreboardSort, { kind: 'task' }>

const DEFAULT_DIRECTION: Record<SortTarget['kind'], SortDirection> = {
  participant: 'asc',
  score: 'desc',
  task: 'desc',
}

function sameTarget(sort: ScoreboardSort, target: SortTarget): boolean {
  if (sort.kind !== target.kind) return false
  if (sort.kind === 'task' && target.kind === 'task') return sort.taskUuid === target.taskUuid
  return true
}

/**
 * Activate a header: no sort -> its natural direction -> the opposite direction
 * -> back to the server order. Cycling back is what keeps the canonical order
 * reachable without a hidden reset control.
 */
export function cycleSort(
  current: ScoreboardSort | null,
  target: SortTarget,
  defaultDirection: SortDirection = DEFAULT_DIRECTION[target.kind],
): ScoreboardSort | null {
  if (current && sameTarget(current, target)) {
    if (current.direction === defaultDirection) {
      return {
        ...current,
        direction: defaultDirection === 'asc' ? 'desc' : 'asc',
      } as ScoreboardSort
    }
    return null
  }
  if (target.kind === 'task') {
    if (!target.taskUuid) return current
    return { kind: 'task', taskUuid: target.taskUuid, direction: defaultDirection }
  }
  return { kind: target.kind, direction: defaultDirection }
}

/** `aria-sort` for the header of `target`. */
export function ariaSortFor(
  sort: ScoreboardSort | null,
  target: SortTarget,
): 'ascending' | 'descending' | 'none' {
  if (!sort || !sameTarget(sort, target)) return 'none'
  return sort.direction === 'asc' ? 'ascending' : 'descending'
}

function compareNumbers(a: number, b: number): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
}

function directionFactor(direction: SortDirection): number {
  return direction === 'asc' ? 1 : -1
}

/**
 * Stable sort over the canonical ranking items. `place`/`score` are copied, not
 * recomputed, and ties fall back to the original server order.
 */
export function sortScoreboardItems(
  items: ScoreboardItem[],
  sort: RankingSort | null,
): ScoreboardItem[] {
  if (!sort) return items
  const factor = directionFactor(sort.direction)
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const primary =
        sort.kind === 'participant'
          ? compareText(a.item.subject.name, b.item.subject.name)
          : compareNumbers(a.item.score, b.item.score)
      if (primary !== 0) return primary * factor
      return a.index - b.index
    })
    .map((entry) => entry.item)
}

/**
 * Stable sort over the matrix rows of the current page.
 *
 * For a task column, solved rows are ordered by their frozen awarded points and
 * unsolved rows always sort last in both directions: "no accepted submission"
 * is absence, not zero points, so it must not jump ahead of a real award.
 */
export function sortMatrixRows(
  rows: ScoreboardMatrixRow[],
  sort: ScoreboardSort | null,
  cells: MatrixCellIndex,
): ScoreboardMatrixRow[] {
  if (!sort) return rows
  const factor = directionFactor(sort.direction)

  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      let primary = 0
      if (sort.kind === 'participant') {
        primary = compareText(a.row.subject.name, b.row.subject.name)
      } else if (sort.kind === 'score') {
        primary = compareNumbers(a.row.score, b.row.score)
      } else {
        const left = matrixAwardedPoints(cells, a.row.subject, sort.taskUuid)
        const right = matrixAwardedPoints(cells, b.row.subject, sort.taskUuid)
        if (left === null && right === null) primary = 0
        else if (left === null) return 1
        else if (right === null) return -1
        else primary = compareNumbers(left, right)
      }
      if (primary !== 0) return primary * factor
      return a.index - b.index
    })
    .map((entry) => entry.row)
}

/**
 * Drop a task sort whose column is no longer on the returned page, so the table
 * never stays sorted by an invisible key. Participant and score sorts stay
 * because they remain visible and meaningful.
 */
export function dropMissingTaskSort(
  sort: ScoreboardSort | null,
  taskUuids: string[],
): ScoreboardSort | null {
  if (!sort || sort.kind !== 'task') return sort
  return taskUuids.includes(sort.taskUuid) ? sort : null
}

/** Short, honest description of what is currently sorted. */
export function sortLabel(
  sort: ScoreboardSort | null,
  columnTitle?: string,
  t: Translate = translate,
): string | null {
  if (!sort) return null
  const ascending = sort.direction === 'asc'
  if (sort.kind === 'participant') {
    return t(ascending ? 'scoreboard.sortLabelParticipantAsc' : 'scoreboard.sortLabelParticipantDesc')
  }
  if (sort.kind === 'score') {
    return t(ascending ? 'scoreboard.sortLabelScoreAsc' : 'scoreboard.sortLabelScoreDesc')
  }
  return t(ascending ? 'scoreboard.sortLabelTaskAsc' : 'scoreboard.sortLabelTaskDesc', {
    title: columnTitle ?? t('boards.task'),
  })
}
