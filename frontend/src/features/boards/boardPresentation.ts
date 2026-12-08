import { formatDateTime, plural } from '@/shared/lib/format'
import type { BoardListItem, ModuleListItem } from '@/shared/types/api'

/**
 * Presentation helpers shared by the participant catalog and board overview.
 *
 * Everything here is derived from fields the current API already returns. There
 * is deliberately no fallback text for absent data ("No schedule set", a board
 * slug, a raw enum): a missing optional field simply drops the line, so the UI
 * never invents state the server did not publish.
 */

export interface BoardSchedule {
  startsAt?: string | null
  endsAt?: string | null
}

const MODULE_TYPE_LABELS: Record<string, string> = {
  TASKS: 'Tasks',
  PENTEST: 'Pentest',
  ATTACK_DEFENSE: 'Attack & Defense',
  EXTENSION: 'Extension',
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return ''
  const formatted = formatDateTime(value)
  return formatted === '—' ? '' : formatted
}

/** One schedule line, or '' when the board has no published window. */
export function scheduleSummary(schedule: BoardSchedule): string {
  const start = dateLabel(schedule.startsAt)
  const end = dateLabel(schedule.endsAt)
  if (start && end) return `${start} → ${end}`
  if (start) return `Starts ${start}`
  if (end) return `Ends ${end}`
  return ''
}

/** Readable module format; never echoes an unknown enum value. */
export function moduleTypeLabel(type: string): string {
  return MODULE_TYPE_LABELS[type] ?? 'Module'
}

export function boardModuleSummary(
  board: Pick<BoardListItem, 'modulesCount' | 'moduleTypes'>,
): string {
  if (board.modulesCount === 0) return 'No modules yet'
  const formats = board.moduleTypes.map(moduleTypeLabel)
  const count = plural(board.modulesCount, 'module')
  return formats.length > 0 ? `${count} · ${formats.join(', ')}` : count
}

/** The single action offered by a catalog row. A link never enrolls. */
export function boardActionLabel(board: Pick<BoardListItem, 'joined'>): string {
  return board.joined ? 'Open' : 'View'
}

/**
 * The module selector must reach the native workspace of a specialized module
 * (same suffix rule as the participant header selector). Task/extension modules
 * share the standard module workspace.
 */
export function moduleWorkspacePath(
  module: Pick<ModuleListItem, 'boardUuid' | 'uuid' | 'type'>,
): string {
  const base = `/boards/${module.boardUuid}/modules/${module.uuid}`
  if (module.type === 'ATTACK_DEFENSE') return `${base}/attack-defense`
  if (module.type === 'PENTEST') return `${base}/pentest`
  return base
}

export interface StandingInput {
  joinedAt?: string | null
  score?: number | null
  place?: number | null
  ratingHidden: boolean
}

/** Compact own standing: one line, only the facts the server publishes. */
export function standingSummary(input: StandingInput): string {
  const parts: string[] = []
  const joinedAt = dateLabel(input.joinedAt)
  if (joinedAt) parts.push(`Joined ${joinedAt}`)
  if (input.score !== null && input.score !== undefined) parts.push(plural(input.score, 'point'))
  if (!input.ratingHidden && input.place !== null && input.place !== undefined) {
    parts.push(`Place ${input.place}`)
  }
  return parts.join(' · ')
}

/**
 * The list endpoint already returns one row per board with a `joined` flag, so a
 * joined public board is not listed twice. This keeps that contract explicit and
 * makes an accidental duplicate response harmless.
 */
export function uniqueBoards(items: BoardListItem[]): BoardListItem[] {
  const seen = new Set<string>()
  const unique: BoardListItem[] = []
  for (const board of items) {
    if (seen.has(board.uuid)) continue
    seen.add(board.uuid)
    unique.push(board)
  }
  return unique
}
