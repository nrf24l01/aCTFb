import { describe, expect, it } from 'vitest'
import { accessModeLabel } from './accessMode'

describe('access mode labels', () => {
  it('labels PUBLIC as discovery, not free enrollment', () => {
    expect(accessModeLabel('PUBLIC')).toBe('Public discovery')
  })

  it('labels INVITE by the canonical join code, not the deprecated invite credential', () => {
    expect(accessModeLabel('INVITE')).toBe('Invite code')
  })

  it('does not mislabel missing or unknown policy as a legacy policy', () => {
    expect(accessModeLabel(undefined)).toBe('Access rules unavailable')
    expect(accessModeLabel('unknown' as never)).toBe('Access rules unavailable')
    expect(accessModeLabel('LEGACY')).toBe('Custom access rules')
  })
})
