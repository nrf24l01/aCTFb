import { describe, expect, it } from 'vitest'
import {
  filterScoreboardItems,
  findOwnRow,
  isSameSubject,
} from '@/features/boards/scoreboard/ranking'
import type { ScoreboardItem } from '@/shared/types/api'

const items: ScoreboardItem[] = [
  { place: 1, subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' }, score: 1500 },
  { place: 1, subject: { type: 'USER', uuid: 'u-2', name: 'Null Pointer' }, score: 1500 },
  { place: 3, subject: { type: 'USER', uuid: 'u-3', name: 'Your team' }, score: 1100 },
]

describe('scoreboard ranking helpers', () => {
  it('matches own rows by subject type and uuid only', () => {
    expect(
      isSameSubject(
        { type: 'TEAM', uuid: 'shared', name: 'A' },
        { type: 'TEAM', uuid: 'shared', name: 'B' },
      ),
    ).toBe(true)
    expect(
      isSameSubject(
        { type: 'USER', uuid: 'shared', name: 'A' },
        { type: 'TEAM', uuid: 'shared', name: 'A' },
      ),
    ).toBe(false)
    expect(isSameSubject(null, items[0]?.subject)).toBe(false)
    expect(isSameSubject(items[0]?.subject, undefined)).toBe(false)
  })

  it('returns the authoritative own row instead of matching by name', () => {
    const renamedOwn: ScoreboardItem = {
      place: 3,
      subject: { type: 'USER', uuid: 'u-3', name: 'Renamed' },
      score: 1100,
    }
    const otherType: ScoreboardItem = {
      place: 4,
      subject: { type: 'TEAM', uuid: 'u-3', name: 'Your team' },
      score: 1,
    }
    expect(findOwnRow(items, renamedOwn)).toBe(items[2])
    expect(findOwnRow(items, null)).toBeNull()
    expect(findOwnRow(items, otherType)).toBeNull()
  })

  it('filters names case-insensitively without renumbering canonical places', () => {
    const filtered = filterScoreboardItems(items, '  NULL ')
    expect(filtered).toHaveLength(1)
    expect(filtered[0]?.place).toBe(1)
    expect(filtered[0]?.subject.name).toBe('Null Pointer')
    expect(filterScoreboardItems(items, '')).toBe(items)
    expect(filterScoreboardItems(items, 'missing')).toEqual([])
  })

  it('keeps tied ranks exactly as the server returned them', () => {
    expect(filterScoreboardItems(items, '').map((item) => item.place)).toEqual([1, 1, 3])
  })
})
