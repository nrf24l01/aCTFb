import type { ScoreboardItem, ScoreSubject } from '@/shared/types/api'

/**
 * Canonical subject identity: the backend owns `type` and `uuid`. A user and a
 * team are never matched by display name, and a shared uuid with a different
 * subject type is a different participant.
 */
export function isSameSubject(
  a?: ScoreSubject | null,
  b?: ScoreSubject | null,
): boolean {
  return Boolean(a && b && a.type === b.type && a.uuid === b.uuid)
}

/**
 * Participant search over the already-authorized ranking response. It only
 * removes rows; the server order and canonical `place` values are untouched,
 * so a filtered list never renumbers ranks locally.
 */
export function filterScoreboardItems(
  items: ScoreboardItem[],
  query: string,
): ScoreboardItem[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return items
  return items.filter((item) => item.subject.name.toLocaleLowerCase().includes(needle))
}

/** The caller's authoritative row, matched by subject type + uuid. */
export function findOwnRow(
  items: ScoreboardItem[],
  own?: ScoreboardItem | null,
): ScoreboardItem | null {
  if (!own) return null
  return items.find((item) => isSameSubject(item.subject, own.subject)) ?? null
}
