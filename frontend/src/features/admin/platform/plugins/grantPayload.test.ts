import { describe, expect, it } from 'vitest'
import { buildGrantRequest } from './grantPayload'

const base = {
  userUuid: '11111111-1111-4111-8111-111111111111',
  permission: 'hello.read',
  boardUuid: '',
  moduleUuid: '',
  expiresAt: '',
}

describe('buildGrantRequest', () => {
  it('requires a directory user instead of a typed identifier', () => {
    expect(buildGrantRequest({ ...base, userUuid: '' })).toEqual({
      ok: false,
      message: 'Choose a user from the directory search.',
    })
    expect(buildGrantRequest({ ...base, userUuid: 'not-a-uuid' }).ok).toBe(false)
  })

  it('requires an explicitly declared permission', () => {
    expect(buildGrantRequest({ ...base, permission: '' })).toEqual({
      ok: false,
      message: 'Choose a declared plugin permission.',
    })
  })

  it('omits empty scopes and keeps exact scoped identifiers', () => {
    const plain = buildGrantRequest(base)
    expect(plain).toEqual({
      ok: true,
      body: { userUuid: base.userUuid, permission: 'hello.read' },
    })

    const scoped = buildGrantRequest({
      ...base,
      boardUuid: ' 22222222-2222-4222-8222-222222222222 ',
      moduleUuid: '33333333-3333-4333-8333-333333333333',
    })
    expect(scoped).toEqual({
      ok: true,
      body: {
        userUuid: base.userUuid,
        permission: 'hello.read',
        boardUuid: '22222222-2222-4222-8222-222222222222',
        moduleUuid: '33333333-3333-4333-8333-333333333333',
      },
    })
  })

  it('converts an optional expiry to an ISO instant and never invents one', () => {
    const without = buildGrantRequest(base)
    expect(without.ok && 'expiresAt' in without.body).toBe(false)

    const withExpiry = buildGrantRequest({ ...base, expiresAt: '2026-12-31T12:30' })
    expect(withExpiry.ok && withExpiry.body.expiresAt).toBe(new Date('2026-12-31T12:30').toISOString())
  })
})
