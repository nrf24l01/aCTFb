import { describe, expect, it } from 'vitest'
import {
  buildMatrixCellIndex,
  filterMatrixRows,
  flattenMatrixGroups,
  findOwnMatrixRow,
  groupMatrixColumns,
  matrixAwardedPoints,
  matrixColumnBounds,
  matrixRowBounds,
  matrixSubjectKey,
} from '@/features/boards/scoreboard/matrix'
import type {
  ScoreboardMatrixColumn,
  ScoreboardMatrixRow,
} from '@/shared/types/api'

const columns: ScoreboardMatrixColumn[] = [
  { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Intro', points: 100 },
  { taskUuid: 't-2', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Cookies', points: 200 },
  { taskUuid: 't-3', moduleUuid: 'm-1', moduleName: 'Web', category: 'Injection', title: 'SQLi', points: 300 },
  { taskUuid: 't-4', moduleUuid: 'm-2', moduleName: 'Crypto', category: 'Classic', title: 'Caesar', points: 50 },
]

const rows: ScoreboardMatrixRow[] = [
  {
    place: 1,
    subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' },
    score: 1500,
    solvedCount: 2,
    cells: [
      { taskUuid: 't-1', awardedPoints: 100 },
      { taskUuid: 't-2', awardedPoints: 40 },
    ],
  },
  {
    place: 1,
    subject: { type: 'USER', uuid: 'u-2', name: 'Null Pointer' },
    score: 1500,
    solvedCount: 1,
    cells: [{ taskUuid: 't-3', awardedPoints: 300 }],
  },
  {
    place: 3,
    subject: { type: 'USER', uuid: 'u-3', name: 'Your team' },
    score: 1100,
    solvedCount: 0,
    cells: [],
  },
]

describe('matrix column grouping', () => {
  it('groups returned columns by module and category in server order', () => {
    const groups = groupMatrixColumns(columns)
    expect(groups.map((group) => group.moduleName)).toEqual(['Web', 'Crypto'])
    expect(groups[0]!.categories.map((category) => category.category)).toEqual([
      'Warmup',
      'Injection',
    ])
    expect(groups[0]!.categories[0]!.columns.map((column) => column.taskUuid)).toEqual(['t-1', 't-2'])
    expect(groups[0]!.categories[1]!.columns.map((column) => column.taskUuid)).toEqual(['t-3'])
    expect(groups[1]!.categories.map((category) => category.category)).toEqual(['Classic'])
    // The group carries columns only: never a module score, rank or total.
    expect(Object.keys(groups[0]!).sort()).toEqual(
      ['categories', 'columns', 'key', 'moduleName', 'moduleUuid'],
    )
  })

  it('buckets a repeated category by module+category identity in first-appearance order (Fix B)', () => {
    // Fix B replaced the old adjacency runs: the same category reappearing
    // later merges into ONE bucket scoped to module+category identity, with
    // source order preserved inside the bucket. The body derives from the same
    // flattened list as the headers, so the reorder is consistent by design
    // and awards map by task UUID, never by position.
    const repeated: ScoreboardMatrixColumn[] = [
      { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'A', points: 10 },
      { taskUuid: 't-2', moduleUuid: 'm-1', moduleName: 'Web', category: 'Injection', title: 'B', points: 20 },
      { taskUuid: 't-3', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'C', points: 30 },
    ]
    const groups = groupMatrixColumns(repeated)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.categories.map((category) => category.category)).toEqual(['Warmup', 'Injection'])
    expect(groups[0]!.categories.map((category) => category.columns.map((column) => column.taskUuid)))
      .toEqual([['t-1', 't-3'], ['t-2']])
    // Header keys stay unique per bucket.
    const keys = groups[0]!.categories.map((category) => category.key)
    expect(new Set(keys).size).toBe(2)
    // The flattened order is bucket order: Warmup tasks first, then Injection.
    expect(flattenMatrixGroups(groups).map((column) => column.taskUuid)).toEqual(['t-1', 't-3', 't-2'])
  })

  it('buckets a page-scoped category into one group regardless of page splits', () => {
    const split: ScoreboardMatrixColumn[] = [
      { taskUuid: 't-2', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'B', points: 20 },
      { taskUuid: 't-5', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'E', points: 50 },
    ]
    const groups = groupMatrixColumns(split)
    expect(groups[0]!.categories).toHaveLength(1)
    expect(groups[0]!.categories[0]!.key).toBe('m-1::Warmup:t-2')
    expect(groups[0]!.categories[0]!.columns).toHaveLength(2)
  })

  it('keeps a module split across a column page as the partial page it is', () => {
    const groups = groupMatrixColumns(columns.slice(1))
    expect(groups.map((group) => group.moduleName)).toEqual(['Web', 'Crypto'])
    expect(groups[0]!.columns).toHaveLength(2)
  })

  it('buckets a non-adjacent repeated module by module identity (Fix B)', () => {
    const interleaved: ScoreboardMatrixColumn[] = [
      { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'A', points: 10 },
      { taskUuid: 't-2', moduleUuid: 'm-2', moduleName: 'Crypto', category: 'Classic', title: 'B', points: 20 },
      { taskUuid: 't-3', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'C', points: 30 },
    ]
    const groups = groupMatrixColumns(interleaved)
    // One bucket per module UUID, first-appearance order, source order kept.
    expect(groups.map((group) => group.moduleName)).toEqual(['Web', 'Crypto'])
    expect(new Set(groups.map((group) => group.key)).size).toBe(2)
    expect(groups.map((group) => group.columns.map((column) => column.taskUuid)))
      .toEqual([['t-1', 't-3'], ['t-2']])
  })

  it('returns no groups for an empty column page', () => {
    expect(groupMatrixColumns([])).toEqual([])
  })
})

describe('matrix cell mapping', () => {
  it('indexes only cells that belong to the returned columns', () => {
    const index = buildMatrixCellIndex(rows, columns)
    expect(matrixAwardedPoints(index, rows[0]!.subject, 't-1')).toBe(100)
    // A frozen award that differs from the current display points stays the award.
    expect(matrixAwardedPoints(index, rows[0]!.subject, 't-2')).toBe(40)
    expect(matrixAwardedPoints(index, rows[0]!.subject, 't-3')).toBeNull()
    expect(matrixAwardedPoints(index, rows[2]!.subject, 't-1')).toBeNull()
  })

  it('drops a cell for a task outside the authorized column page', () => {
    const leaky: ScoreboardMatrixRow[] = [
      { ...rows[0]!, cells: [...rows[0]!.cells, { taskUuid: 't-hidden', awardedPoints: 999 }] },
    ]
    const index = buildMatrixCellIndex(leaky, columns)
    expect(matrixAwardedPoints(index, leaky[0]!.subject, 't-hidden')).toBeNull()
    expect(index.get(matrixSubjectKey(leaky[0]!.subject))?.size).toBe(2)
  })

  it('keys subjects by type and uuid, never by display name', () => {
    expect(matrixSubjectKey({ type: 'TEAM', uuid: 'same', name: 'A' })).toBe('TEAM:same')
    expect(matrixSubjectKey({ type: 'USER', uuid: 'same', name: 'A' })).toBe('USER:same')
  })
})

describe('matrix own row and search', () => {
  it('finds the own row by subject type and uuid only', () => {
    expect(findOwnMatrixRow(rows, { type: 'USER', uuid: 'u-3', name: 'Renamed' })).toBe(rows[2])
    expect(findOwnMatrixRow(rows, { type: 'TEAM', uuid: 'u-3', name: 'Your team' })).toBeNull()
    expect(findOwnMatrixRow(rows, null)).toBeNull()
  })

  it('filters names without renumbering places or retying ranks', () => {
    expect(filterMatrixRows(rows, '  null ').map((row) => row.place)).toEqual([1])
    expect(filterMatrixRows(rows, '')).toBe(rows)
    expect(filterMatrixRows(rows, 'missing')).toEqual([])
    expect(filterMatrixRows(rows, '').map((row) => row.place)).toEqual([1, 1, 3])
  })
})

describe('matrix page bounds', () => {
  it('echoes the applied row page and never silently hides a further page', () => {
    const first = matrixRowBounds({ offset: 0, items: rows, total: 120 })
    expect(first).toEqual({ from: 1, to: 3, total: 120, hasPrevious: false, hasNext: true })

    const middle = matrixRowBounds({ offset: 50, items: Array(50).fill(rows[0]), total: 120 })
    expect(middle).toEqual({ from: 51, to: 100, total: 120, hasPrevious: true, hasNext: true })

    const last = matrixRowBounds({ offset: 100, items: Array(20).fill(rows[0]), total: 120 })
    expect(last).toEqual({ from: 101, to: 120, total: 120, hasPrevious: true, hasNext: false })
  })

  it('keeps the column page independent from the row page', () => {
    const page = matrixColumnBounds({ columnOffset: 150, columns: Array(150).fill(columns[0]), columnsTotal: 320 })
    expect(page).toEqual({ from: 151, to: 300, total: 320, hasPrevious: true, hasNext: true })
    expect(matrixColumnBounds({ columnOffset: 300, columns: Array(20).fill(columns[0]), columnsTotal: 320 }))
      .toEqual({ from: 301, to: 320, total: 320, hasPrevious: true, hasNext: false })
  })

  it('reports an empty page without inventing a range', () => {
    expect(matrixRowBounds({ offset: 0, items: [], total: 0 })).toEqual({
      from: 0,
      to: 0,
      total: 0,
      hasPrevious: false,
      hasNext: false,
    })
  })
})
