import { translate } from '@/shared/i18n'
import { formatDateTime } from '@/shared/lib/format'
import type { BoardListItem, ModuleListItem } from '@/shared/types/api'

/**
 * Presentation helpers shared by the participant catalog and board overview.
 *
 * Everything here is derived from fields the current API already returns. There
 * is deliberately no fallback text for absent data ("No schedule set", a board
 * slug, a raw enum): a missing optional field simply drops the line, so the UI
 * never invents state the server did not publish.
 *
 * Every label is translated at call time (never captured at module import), and
 * a component can pass its reactive `t` so a locale switch retranslates it.
 */

export interface BoardSchedule {
  startsAt?: string | null
  endsAt?: string | null
}

/** Same shape as `useI18n().t`. */
type Translate = (key: string, params?: Record<string, unknown>, plural?: number) => string

const MODULE_TYPE_KEYS: Record<string, string> = {
  TASKS: 'boards.moduleFormat.tasks',
  PENTEST: 'specialized.pentest',
  ATTACK_DEFENSE: 'specialized.attackDefense',
  EXTENSION: 'boards.moduleFormat.extension',
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return ''
  const formatted = formatDateTime(value)
  return formatted === '—' ? '' : formatted
}

/** One schedule line, or '' when the board has no published window. */
export function scheduleSummary(schedule: BoardSchedule, t: Translate = translate): string {
  const start = dateLabel(schedule.startsAt)
  const end = dateLabel(schedule.endsAt)
  if (start && end) return `${start} → ${end}`
  if (start) return t('boards.schedule.starts', { date: start })
  if (end) return t('boards.schedule.ends', { date: end })
  return ''
}

/** Readable module format; never echoes an unknown enum value. */
export function moduleTypeLabel(type: string, t: Translate = translate): string {
  const key = MODULE_TYPE_KEYS[type]
  return key ? t(key) : t('boards.module')
}

export function boardModuleSummary(
  board: Pick<BoardListItem, 'modulesCount' | 'moduleTypes'>,
  t: Translate = translate,
): string {
  if (board.modulesCount === 0) return t('boards.noModulesYet')
  const formats = board.moduleTypes.map((type) => moduleTypeLabel(type, t))
  const count = t('boards.modules', { count: board.modulesCount }, board.modulesCount)
  return formats.length > 0 ? `${count} · ${formats.join(', ')}` : count
}

/** The single action offered by a catalog row. A link never enrolls. */
export function boardActionLabel(
  board: Pick<BoardListItem, 'joined'>,
  t: Translate = translate,
): string {
  return board.joined ? t('boards.open') : t('boards.view')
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
export function standingSummary(input: StandingInput, t: Translate = translate): string {
  const parts: string[] = []
  const joinedAt = dateLabel(input.joinedAt)
  if (joinedAt) parts.push(t('boards.standing.joinedAt', { date: joinedAt }))
  if (input.score !== null && input.score !== undefined) {
    parts.push(t('common.points', { count: input.score }, input.score))
  }
  if (!input.ratingHidden && input.place !== null && input.place !== undefined) {
    parts.push(t('boards.standing.place', { place: input.place }))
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
