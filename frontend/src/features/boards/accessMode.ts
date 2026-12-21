import { translate } from '@/shared/i18n'
import type { BoardAccessMode, ParticipationMode } from '@/shared/types/api'

/** Same shape as `useI18n().t`. */
type Translate = (key: string, params?: Record<string, unknown>) => string

const ACCESS_MODE_KEYS: Record<BoardAccessMode, string> = {
  PUBLIC: 'boards.accessMode.public',
  AUDIENCE: 'boards.accessMode.audience',
  INVITE: 'boards.accessMode.invite',
  LEGACY: 'boards.accessMode.legacy',
}

const PARTICIPATION_KEYS: Record<ParticipationMode, string> = {
  INDIVIDUAL: 'boards.participation.individual',
  TEAM: 'boards.participation.teams',
}

export function accessModeLabel(
  mode: BoardAccessMode | undefined,
  t: Translate = translate,
): string {
  const key = mode ? ACCESS_MODE_KEYS[mode] : undefined
  return key ? t(key) : t('boards.accessMode.unavailable')
}

export function participationLabel(
  mode: ParticipationMode,
  t: Translate = translate,
): string {
  const key = PARTICIPATION_KEYS[mode]
  return key ? t(key) : mode
}

// Whether a board has a *legacy* sealed invite code cannot be derived from the
// board DTO: it depends on `boards.invite_code_hash`, which the API does not
// expose. The admin page therefore treats the canonical join code panel as the
// only automatic surface and offers the legacy reveal as an explicit action.
