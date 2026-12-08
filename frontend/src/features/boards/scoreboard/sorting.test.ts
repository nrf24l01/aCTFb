import { describe, expect, it } from 'vitest'
import { buildMatrixCellIndex } from '@/features/boards/scoreboard/matrix'
import {
  ariaSortFor,
  cycleSort,
  dropMissingTaskSort,
  sortLabel,
  sortMatrixRows,
  sortScoreboardItems,
} from '@/features/boards/scoreboard/sorting'
import type { ScoreboardSort } from '@/features/boards/scoreboard/sorting'
import type {
  ScoreboardItem,
  ScoreboardMatrixColumn,
  ScoreboardMatrixRow,
} from '@/shared/types/api'

const items: ScoreboardItem[] = [
  { place: 1, subject: { type: 'USER', uuid: 'u-1', name: 'Zulu' }, score: 1500 },
  { place: 1, subject: { type: 'USER', uuid: 'u-2', name: 'alpha' }, score: 1500 },
  { place: 3, subject: { type: 'USER', uuid: 'u-3', name: 'Mike' }, score: 1100 },
]

const columns: ScoreboardMatrixColumn[] = [
  { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Intro', points: 100 },
  { taskUuid: 't-2', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Cookies', points: 200 },
]

const rows: ScoreboardMatrixRow[] = [
  {
    place: 1,
    subject: { type: 'USER', uuid: 'u-1', name: 'Zulu' },
    score: 1500,
    solvedCount: 1,
    cells: [{ taskUuid: 't-1', awardedPoints: 40 }],
  },
  {
    place: 1,
    subject: { type: 'USER', uuid: 'u-2', name: 'alpha' },
    score: 1500,
    solvedCount: 1,
    cells: [{ taskUuid: 't-1', awardedPoints: 100 }],
  },
  {
    place: 3,
    subject: { type: 'USER', uuid: 'u-3', name: 'Mike' },
    score: 1100,
    solvedCount: 0,
    cells: [],
  },
]

const cells = buildMatrixCellIndex(rows, columns)

describe('sort activation and aria state', () => {
  it('cycles server order -> natural direction -> opposite -> server order', () => {
    expect(cycleSort(null, { kind: 'participant' })).toEqual({
      kind: 'participant',
      direction: 'asc',
    })
    expect(cycleSort({ kind: 'participant', direction: 'asc' }, { kind: 'participant' })).toEqual({
      kind: 'participant',
      direction: 'desc',
    })
    expect(cycleSort({ kind: 'participant', direction: 'desc' }, { kind: 'participant' })).toBeNull()

    // Score and task sort descending first: the interesting rows are at the top.
    expect(cycleSort(null, { kind: 'score' })).toEqual({ kind: 'score', direction: 'desc' })
    expect(cycleSort(null, { kind: 'task', taskUuid: 't-1' })).toEqual({
      kind: 'task',
      taskUuid: 't-1',
      direction: 'desc',
    })
  })

  it('switches target without carrying the previous direction', () => {
    const next = cycleSort({ kind: 'participant', direction: 'desc' }, { kind: 'score' })
    expect(next).toEqual({ kind: 'score', direction: 'desc' })
    const other = cycleSort({ kind: 'task', taskUuid: 't-1', direction: 'desc' }, {
      kind: 'task',
      taskUuid: 't-2',
    })
    expect(other).toEqual({ kind: 'task', taskUuid: 't-2', direction: 'desc' })
  })

  it('reports aria-sort per header and none elsewhere', () => {
    const sort: ScoreboardSort = { kind: 'task', taskUuid: 't-1', direction: 'asc' }
    expect(ariaSortFor(sort, { kind: 'task', taskUuid: 't-1' })).toBe('ascending')
    expect(ariaSortFor(sort, { kind: 'task', taskUuid: 't-2' })).toBe('none')
    expect(ariaSortFor(sort, { kind: 'participant' })).toBe('none')
    expect(ariaSortFor(null, { kind: 'score' })).toBe('none')
  })
})

describe('ranking sort', () => {
  it('sorts by participant name in both directions', () => {
    expect(
      sortScoreboardItems(items, { kind: 'participant', direction: 'asc' }).map(
        (item) => item.subject.name,
      ),
    ).toEqual(['alpha', 'Mike', 'Zulu'])
    expect(
      sortScoreboardItems(items, { kind: 'participant', direction: 'desc' }).map(
        (item) => item.subject.name,
      ),
    ).toEqual(['Zulu', 'Mike', 'alpha'])
  })

  it('keeps canonical places and the server order of tied scores', () => {
    const sorted = sortScoreboardItems(items, { kind: 'score', direction: 'desc' })
    expect(sorted.map((item) => item.score)).toEqual([1500, 1500, 1100])
    // Ties keep the server's order (Zulu before alpha) and both stay place 1.
    expect(sorted.map((item) => item.subject.uuid)).toEqual(['u-1', 'u-2', 'u-3'])
    expect(sorted.map((item) => item.place)).toEqual([1, 1, 3])
    expect(sorted[0]).toBe(items[0])
  })

  it('never re-ties places when the score sort is ascending', () => {
    const sorted = sortScoreboardItems(items, { kind: 'score', direction: 'asc' })
    expect(sorted.map((item) => item.subject.uuid)).toEqual(['u-3', 'u-1', 'u-2'])
    expect(sorted.map((item) => item.place)).toEqual([3, 1, 1])
  })

  it('returns the original array when no sort is active', () => {
    expect(sortScoreboardItems(items, null)).toBe(items)
  })
})

describe('matrix sort', () => {
  it('sorts by board score without recomputing score or place', () => {
    const sorted = sortMatrixRows(rows, { kind: 'score', direction: 'asc' }, cells)
    expect(sorted.map((row) => row.subject.uuid)).toEqual(['u-3', 'u-1', 'u-2'])
    expect(sorted.map((row) => row.score)).toEqual([1100, 1500, 1500])
    expect(sorted.map((row) => row.place)).toEqual([3, 1, 1])
  })

  it('sorts a task column by awarded points and keeps unsolved last in both directions', () => {
    const desc = sortMatrixRows(rows, { kind: 'task', taskUuid: 't-1', direction: 'desc' }, cells)
    expect(desc.map((row) => row.subject.uuid)).toEqual(['u-2', 'u-1', 'u-3'])
    expect(desc.at(-1)?.solvedCount).toBe(0)

    const asc = sortMatrixRows(rows, { kind: 'task', taskUuid: 't-1', direction: 'asc' }, cells)
    // An unsolved cell is absence, not zero points, so it never jumps ahead.
    expect(asc.map((row) => row.subject.uuid)).toEqual(['u-1', 'u-2', 'u-3'])
  })

  it('uses the frozen awarded points, not the current display points', () => {
    const sorted = sortMatrixRows(rows, { kind: 'task', taskUuid: 't-1', direction: 'desc' }, cells)
    // u-2 has 100 awarded, u-1 only 40, although the column displays 100.
    expect(sorted[0]?.subject.uuid).toBe('u-2')
  })

  it('keeps the server row order for rows that tie on the sort key', () => {
    const tied: ScoreboardMatrixRow[] = [
      { ...rows[0]!, cells: [] },
      { ...rows[1]!, cells: [] },
      { ...rows[2]!, cells: [] },
    ]
    const sorted = sortMatrixRows(
      tied,
      { kind: 'task', taskUuid: 't-1', direction: 'desc' },
      buildMatrixCellIndex(tied, columns),
    )
    expect(sorted.map((row) => row.subject.uuid)).toEqual(['u-1', 'u-2', 'u-3'])
  })

  it('drops a task sort whose column left the page but keeps other sorts', () => {
    expect(dropMissingTaskSort({ kind: 'task', taskUuid: 't-1', direction: 'desc' }, ['t-1'])).toEqual({
      kind: 'task',
      taskUuid: 't-1',
      direction: 'desc',
    })
    expect(dropMissingTaskSort({ kind: 'task', taskUuid: 't-1', direction: 'desc' }, ['t-2'])).toBeNull()
    const scoreSort: ScoreboardSort = { kind: 'score', direction: 'asc' }
    expect(dropMissingTaskSort(scoreSort, ['t-2'])).toBe(scoreSort)
    expect(dropMissingTaskSort(null, [])).toBeNull()
  })

  it('describes the active sort for the visible scope note', () => {
    expect(sortLabel(null)).toBeNull()
    expect(sortLabel({ kind: 'participant', direction: 'asc' })).toBe('participant name, ascending')
    expect(sortLabel({ kind: 'score', direction: 'desc' })).toBe('board score, descending')
    expect(sortLabel({ kind: 'task', taskUuid: 't-1', direction: 'desc' }, 'Intro')).toBe(
      'awarded points for “Intro”, descending',
    )
  })
})
