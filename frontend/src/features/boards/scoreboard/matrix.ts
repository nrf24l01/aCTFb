import type {
  ScoreboardMatrixColumn,
  ScoreboardMatrixResponse,
  ScoreboardMatrixRow,
  ScoreSubject,
} from '@/shared/types/api'
import { isSameSubject } from '@/features/boards/scoreboard/ranking'

/**
 * Server bounds of `GET /boards/{boardUuid}/scoreboard/matrix`
 * (docs/swagger.yaml). The matrix never asks for more than these, so a large
 * board always stays a bounded payload.
 */
export const MATRIX_ROW_LIMIT = 50
export const MATRIX_ROW_LIMIT_MAX = 100
export const MATRIX_COLUMN_LIMIT = 150
export const MATRIX_COLUMN_LIMIT_MAX = 150

export interface MatrixCategoryGroup {
  /**
   * Stable header identity: module + category + the first task of this
   * contiguous run. A repeated category later in the page is a new run with a
   * different key, so header keys never collide.
   */
  key: string
  category: string
  columns: ScoreboardMatrixColumn[]
}

export interface MatrixModuleGroup {
  /** Module + first task of this contiguous run. */
  key: string
  moduleUuid: string
  moduleName: string
  /** Columns of this module inside the returned page, in server order. */
  columns: ScoreboardMatrixColumn[]
  categories: MatrixCategoryGroup[]
}

/**
 * Group the returned columns into *contiguous* module and category runs,
 * keeping the exact server column order.
 *
 * The server orders columns by module sort order and then task creation time,
 * not by category, so the same category can reappear later in a page
 * (`Warmup, Injection, Warmup`). Merging those occurrences would reorder the
 * table and produce a wrong `colspan`, so every header describes one adjacent
 * run only. A page can also begin or end inside a module, so a group describes
 * only the returned page: it never implies a module score, module rank or a
 * complete module.
 */
export function groupMatrixColumns(columns: ScoreboardMatrixColumn[]): MatrixModuleGroup[] {
  const groups: MatrixModuleGroup[] = []
  const moduleIndex = new Map<string, MatrixModuleGroup>()
  const categoryIndex = new Map<string, MatrixCategoryGroup>()

  for (const column of columns) {
    // Fix B: buckets are scoped to module AND category identity, never to
    // adjacency in the source array. An interleaved source order (A1, B1,
    // A2, B2) still yields one A bucket and one B bucket per module, in
    // first-appearance order, with source order preserved inside each bucket.
    // Distinct categories that merely share a label keep separate identities
    // because the key includes the module UUID. Uncategorized columns get an
    // explicit per-module bucket (the empty category string is its key).
    let module = moduleIndex.get(column.moduleUuid)
    if (!module) {
      module = {
        key: `${column.moduleUuid}:${column.taskUuid}`,
        moduleUuid: column.moduleUuid,
        moduleName: column.moduleName,
        columns: [],
        categories: [],
      }
      moduleIndex.set(column.moduleUuid, module)
      groups.push(module)
    }
    module.columns.push(column)

    const categoryKey = `${column.moduleUuid}::${column.category}`
    let category = categoryIndex.get(categoryKey)
    if (!category) {
      category = {
        key: `${categoryKey}:${column.taskUuid}`,
        category: column.category,
        columns: [],
      }
      categoryIndex.set(categoryKey, category)
      module.categories.push(category)
    }
    category.columns.push(column)
  }

  return groups
}

/**
 * Fix B: the one ordered column list. Headers, spans, ordinals, jump options
 * AND the body cells all derive from this flattened bucket order, so a header
 * can never sit over a different task's cells. Awards are looked up by task
 * UUID (never by array index), so reordering is presentation-only.
 */
export function flattenMatrixGroups(groups: MatrixModuleGroup[]): ScoreboardMatrixColumn[] {
  return groups.flatMap((group) => group.categories.flatMap((category) => category.columns))
}

/** Canonical subject identity: the server owns `type` and `uuid`. */
export function matrixSubjectKey(subject: ScoreSubject): string {
  return `${subject.type}:${subject.uuid}`
}

/** Subject key -> task uuid -> awarded points, restricted to returned columns. */
export type MatrixCellIndex = Map<string, Map<string, number>>

/**
 * Cell lookup for the returned page.
 *
 * Only cells whose task is one of the returned columns are indexed, so a cell
 * can never create a column or leak a task outside the authorized page. The
 * values are the frozen awarded points; they are displayed per cell and are
 * never summed into `score` or used to recompute `place`.
 */
export function buildMatrixCellIndex(
  rows: ScoreboardMatrixRow[],
  columns: ScoreboardMatrixColumn[],
): MatrixCellIndex {
  const columnIds = new Set(columns.map((column) => column.taskUuid))
  const index: MatrixCellIndex = new Map()

  for (const row of rows) {
    const cells = new Map<string, number>()
    for (const cell of row.cells) {
      if (!columnIds.has(cell.taskUuid)) continue
      cells.set(cell.taskUuid, cell.awardedPoints)
    }
    index.set(matrixSubjectKey(row.subject), cells)
  }

  return index
}

/** Awarded points for a subject/column pair, or `null` when it is unsolved. */
export function matrixAwardedPoints(
  index: MatrixCellIndex,
  subject: ScoreSubject,
  taskUuid: string,
): number | null {
  return index.get(matrixSubjectKey(subject))?.get(taskUuid) ?? null
}

/** Subject key -> set of returned column uuids where the subject owns First Blood. */
export type MatrixFirstBloodIndex = Map<string, Set<string>>

/**
 * First Blood lookup for the returned page. Mirrors the cell index: only cells
 * inside the returned columns are indexed, so a page can never leak an
 * achievement outside the authorized columns.
 */
export function buildMatrixFirstBloodIndex(
  rows: ScoreboardMatrixRow[],
  columns: ScoreboardMatrixColumn[],
): MatrixFirstBloodIndex {
  const columnIds = new Set(columns.map((column) => column.taskUuid))
  const index: MatrixFirstBloodIndex = new Map()

  for (const row of rows) {
    const owned = new Set<string>()
    for (const cell of row.cells) {
      if (!columnIds.has(cell.taskUuid) || !cell.firstBlood) continue
      owned.add(cell.taskUuid)
    }
    index.set(matrixSubjectKey(row.subject), owned)
  }

  return index
}

/** True when the subject owns First Blood for the column. */
export function matrixHasFirstBlood(
  index: MatrixFirstBloodIndex,
  subject: ScoreSubject,
  taskUuid: string,
): boolean {
  return index.get(matrixSubjectKey(subject))?.has(taskUuid) ?? false
}

/**
 * The caller's own matrix row, matched by subject type + uuid. The matrix row
 * itself is not used to establish identity: `getMyScoreboardEntry` stays the
 * authoritative own entry and this only finds its row.
 */
export function findOwnMatrixRow(
  rows: ScoreboardMatrixRow[],
  own?: ScoreSubject | null,
): ScoreboardMatrixRow | null {
  if (!own) return null
  return rows.find((row) => isSameSubject(row.subject, own)) ?? null
}

/**
 * Participant search over the already-authorized matrix page. It only removes
 * rows; server order and canonical `place` values are untouched, so a filtered
 * matrix never renumbers ranks or reties them.
 */
export function filterMatrixRows(
  rows: ScoreboardMatrixRow[],
  query: string,
): ScoreboardMatrixRow[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return rows
  return rows.filter((row) => row.subject.name.toLocaleLowerCase().includes(needle))
}

export interface MatrixPageBounds {
  /** 1-based first item on this page, 0 when the page is empty. */
  from: number
  /** 1-based last item on this page, 0 when the page is empty. */
  to: number
  total: number
  hasPrevious: boolean
  hasNext: boolean
}

function pageBounds(offset: number, count: number, total: number): MatrixPageBounds {
  const safeOffset = Math.max(0, offset)
  return {
    from: count === 0 ? 0 : safeOffset + 1,
    to: safeOffset + count,
    total,
    hasPrevious: safeOffset > 0,
    hasNext: safeOffset + count < total,
  }
}

/** Row bounds echo the applied server page, not the locally requested one. */
export function matrixRowBounds(
  matrix: Pick<ScoreboardMatrixResponse, 'offset' | 'items' | 'total'>,
): MatrixPageBounds {
  return pageBounds(matrix.offset, matrix.items.length, matrix.total)
}

/** Column bounds echo the applied server page. */
export function matrixColumnBounds(
  matrix: Pick<ScoreboardMatrixResponse, 'columnOffset' | 'columns' | 'columnsTotal'>,
): MatrixPageBounds {
  return pageBounds(matrix.columnOffset, matrix.columns.length, matrix.columnsTotal)
}
