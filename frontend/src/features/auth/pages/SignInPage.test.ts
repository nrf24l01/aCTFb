import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import SignInPage from './SignInPage.vue'
import { ApiError } from '@/shared/api/errors'

const replace = vi.fn()
const signIn = vi.fn()
const route: { query: Record<string, unknown> } = { query: {} }
const sessionState = {
  status: 'anonymous' as string,
  user: null,
  error: null as string | null,
  sessionLost: false,
}

vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ replace }),
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: sessionState, signIn }),
}))

async function mountPage() {
  const wrapper = mount(SignInPage)
  await flushPromises()
  return wrapper
}

async function submit(wrapper: ReturnType<typeof mount>) {
  await wrapper.get('#sign-in-username').setValue('learner')
  await wrapper.get('#sign-in-password').setValue('secret-password')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

beforeEach(() => {
  replace.mockReset()
  signIn.mockReset()
  route.query = {}
  sessionState.status = 'anonymous'
  sessionState.error = null
  sessionState.sessionLost = false
  signIn.mockResolvedValue(undefined)
  replace.mockResolvedValue(undefined)
})

describe('SignInPage redirects', () => {
  it('keeps an internal return path', async () => {
    route.query = { redirect: '/boards/demo-board' }
    const wrapper = await mountPage()

    await submit(wrapper)

    expect(signIn).toHaveBeenCalledWith('learner', 'secret-password')
    expect(replace).toHaveBeenCalledWith('/boards/demo-board')
  })

  it('rejects protocol-relative and absolute redirects', async () => {
    route.query = { redirect: '//evil.example/steal' }
    const wrapper = await mountPage()

    await submit(wrapper)

    expect(replace).toHaveBeenCalledWith('/boards')
  })

  it('falls back to boards when no redirect was requested', async () => {
    const wrapper = await mountPage()

    await submit(wrapper)

    expect(replace).toHaveBeenCalledWith('/boards')
  })
})

describe('SignInPage messaging', () => {
  it('does not claim a registration email was sent', async () => {
    route.query = { notice: 'registered' }
    const wrapper = await mountPage()

    const text = wrapper.text()
    expect(text).toContain('Account created.')
    expect(text).toContain('request a confirmation link from your profile')
    expect(text.toLowerCase()).not.toContain('check your inbox')
  })

  it('does not reveal whether a username exists on a failed sign-in', async () => {
    signIn.mockRejectedValue(new ApiError(401, {
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid credentials',
      path: '/api/v2/auth/login',
      timestamp: '2026-12-01T10:00:00Z',
      traceId: 'trace-sign-in',
    }))
    const wrapper = await mountPage()

    await submit(wrapper)

    expect(wrapper.text()).toContain('Invalid username or password.')
    expect(wrapper.text()).not.toContain('No account')
    expect(replace).not.toHaveBeenCalled()
  })

  it('distinguishes an unreachable session from denied credentials', async () => {
    sessionState.status = 'unavailable'
    sessionState.error = 'Cannot reach the server. Check your connection and retry.'
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Cannot reach the server.')
  })
})
