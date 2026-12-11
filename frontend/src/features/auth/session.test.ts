import { beforeEach, expect, it, vi } from 'vitest'
import type { Me } from '@/shared/types/api'

const coordination = vi.hoisted(() => ({ receive: null as null | ((type: string) => void), publish: vi.fn() }))
vi.mock('@/shared/api/sessionCoordination', () => ({
  subscribeSessionInvalidation: (callback: (type: string) => void) => { coordination.receive = callback; return () => {} },
  publishSessionInvalidation: coordination.publish,
}))
const api = vi.hoisted(() => ({ login: vi.fn(), logout: vi.fn(), getMe: vi.fn() }))
vi.mock('./api/auth', () => api)
vi.mock('@/shared/api/client', () => ({
  clearAccessToken: vi.fn(), onAuthLost: vi.fn(), refreshAccessToken: vi.fn().mockResolvedValue('token'),
}))

beforeEach(() => {
  vi.resetModules()
  api.login.mockReset().mockResolvedValue({ user: { uuid: 'alice', roles: ['user'] } as Me })
  api.logout.mockReset().mockResolvedValue(undefined)
  coordination.receive = null
  coordination.publish.mockClear()
})

it.each(['signed-out', 'identity-changed'])('clears private session state on remote %s without echoing it', async (type) => {
  const session = await import('./session')
  await session.signIn('alice', 'not-persisted')
  expect(session.useSession().state.user?.uuid).toBe('alice')
  coordination.publish.mockClear()
  expect(coordination.receive).toBeTypeOf('function')
  coordination.receive!(type)
  expect(session.useSession().state.user).toBeNull()
  expect(session.useSession().state.status).toBe('anonymous')
  expect(session.useSession().state.sessionLost).toBe(true)
  expect(coordination.publish).not.toHaveBeenCalled()
})

it('does not restore a user from an obsolete bootstrap after logout', async () => {
  let finish!: (value: Me) => void
  api.getMe.mockImplementationOnce(() => new Promise<Me>((resolve) => { finish = resolve }))
  const session = await import('./session')
  const pending = session.initSession()
  await vi.waitFor(() => expect(finish).toBeDefined())
  await session.signOut()
  finish({ uuid: 'old-account', roles: ['user'] } as Me)
  await pending
  expect(session.useSession().state.user).toBeNull()
  expect(session.useSession().state.status).toBe('anonymous')
})
