import { translate } from '@/shared/i18n'

export function validateSlug(value: string): string | undefined {
  if (value.length < 3 || value.length > 64) return translate('studio.validation.slugLength')
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    return translate('studio.validation.slugChars')
  }
  return undefined
}

export function validateBoardName(value: string): string | undefined {
  if (value.length < 1 || value.length > 128) return translate('studio.validation.nameLength')
  return undefined
}

export function validateModuleName(value: string): string | undefined {
  return validateBoardName(value)
}

export function validateTaskTitle(value: string): string | undefined {
  if (value.length < 1 || value.length > 128) return translate('studio.validation.titleLength')
  return undefined
}

export function validateCategory(value: string): string | undefined {
  if (value.length < 1 || value.length > 64) return translate('studio.validation.categoryLength')
  return undefined
}

export function validatePoints(value: number): string | undefined {
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000_000) {
    return translate('studio.validation.pointsRange')
  }
  return undefined
}

/** AdminTaskCreateRequest requires acceptedAnswers for FLAG, 1..100 unique. */
export function parseAcceptedAnswers(value: string): { answers: string[]; problem?: string } {
  const answers = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (answers.length === 0) return { answers, problem: translate('studio.validation.answersRequired') }
  if (answers.length > 100) return { answers, problem: translate('studio.validation.answersTooMany') }
  if (answers.some((answer) => answer.length > 1024)) {
    return { answers, problem: translate('studio.validation.answerTooLong') }
  }
  if (new Set(answers).size !== answers.length) {
    return { answers, problem: translate('studio.validation.answersUnique') }
  }
  return { answers }
}

export function parseDateWindow(
  startsAt: string,
  endsAt: string,
): { startsAt: string | null; endsAt: string | null; problem?: string } {
  const start = startsAt ? new Date(startsAt) : null
  const end = endsAt ? new Date(endsAt) : null
  if (start && Number.isNaN(start.getTime())) {
    return { startsAt: null, endsAt: null, problem: translate('studio.validation.startInvalid') }
  }
  if (end && Number.isNaN(end.getTime())) {
    return { startsAt: null, endsAt: null, problem: translate('studio.validation.endInvalid') }
  }
  if (start && end && start.getTime() >= end.getTime()) {
    return { startsAt: null, endsAt: null, problem: translate('studio.validation.endAfterStart') }
  }
  return {
    startsAt: start ? start.toISOString() : null,
    endsAt: end ? end.toISOString() : null,
  }
}