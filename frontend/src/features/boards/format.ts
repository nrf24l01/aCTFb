import { translate } from '@/shared/i18n'

/** Same shape as `useI18n().t`. */
type Translate = (key: string, params?: Record<string, unknown>) => string

export function moduleFormatLabel(
  type: string,
  allowedTaskTypes: string[],
  t: Translate = translate,
): string {
  if (type === 'PENTEST') return t('specialized.pentest')
  if (type === 'ATTACK_DEFENSE') return t('specialized.attackDefense')
  if (type === 'EXTENSION') return t('boards.moduleFormat.extension')
  const single = allowedTaskTypes.length === 1 ? allowedTaskTypes[0] : ''
  switch (single) {
    case 'FLAG':
      return t('boards.moduleFormat.flagChallenges')
    case 'MANUAL':
      return t('boards.moduleFormat.manualReview')
    case 'INSTANCE':
      return t('boards.moduleFormat.instanceTasks')
    default:
      return t('boards.moduleFormat.mixedLegacy')
  }
}

export function taskTypeLabel(type: string, t: Translate = translate): string {
  switch (type) {
    case 'FLAG':
      return t('challenges.type.flag')
    case 'MANUAL':
      return t('challenges.type.manual')
    case 'INSTANCE':
      return t('challenges.type.instance')
    case 'EXPLOIT':
      return t('challenges.type.exploit')
    case 'PATCH':
      return t('challenges.type.patch')
    case 'PENTEST_REPORT':
      return t('challenges.type.pentestReport')
    case 'EXTENSION':
      return t('challenges.type.extension')
    default:
      return type
  }
}
