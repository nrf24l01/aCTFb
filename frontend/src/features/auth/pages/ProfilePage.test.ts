import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ProfilePage from './ProfilePage.vue'
import { changePassword, requestEmailVerification, updateMe } from '@/features/auth/api/auth'
import { THEME_STORAGE_KEY } from '@/shared/theme'
import type { Me } from '@/shared/types/api'

const replace = vi.fn()
const refreshUser = vi.fn()
const forgetSession = vi.fn()
const sessionState: { status: string; user: Me | null } = { status: 'authenticated', user: null }

vi.mock('vue-router', () => ({
  useRouter: () => ({ replace }),
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: sessionState, refreshUser, forgetSession }),
}))

vi.mock('@/features/auth/api/auth', () => ({
  updateMe: vi.fn(),
  changePassword: vi.fn(),
  requestEmailVerification: vi.fn(),
}))

const updateMeMock = vi.mocked(updateMe)
const changePasswordMock = vi.mocked(changePassword)
const requestVerificationMock = vi.mocked(requestEmailVerification)

function account(overrides: Partial<Me> = {}): Me {
  return {
    uuid: 'user-1',
    username: 'learner',
    email: 'learner@example.test',
    emailVerified: false,
    roles: ['user'],
    createdAt: '2026-11-01T10:00:00Z',
    ...overrides,
  }
}

function headingText(wrapper: ReturnType<typeof mount>): string[] {
  return wrapper.findAll('h2').map((heading) => heading.text())
}

async function mountPage() {
  const wrapper = mount(ProfilePage, {
    global: { stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' } } },
  })
  await flushPromises()
  return wrapper
}

async function submitFormWith(wrapper: ReturnType<typeof mount>, label: string) {
  const button = wrapper.findAll('button').find((item) => item.text() === label)
  expect(button, `button ${label}`).toBeTruthy()
  const form = button!.element.closest('form')
  if (form) {
    await form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
  } else {
    await button!.trigger('click')
  }
  await flushPromises()
}

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  replace.mockReset()
  refreshUser.mockReset()
  forgetSession.mockReset()
  updateMeMock.mockReset()
  changePasswordMock.mockReset()
  requestVerificationMock.mockReset()
  sessionState.status = 'authenticated'
  sessionState.user = account()
  replace.mockResolvedValue(undefined)
  refreshUser.mockResolvedValue(undefined)
})

describe('ProfilePage account grouping', () => {
  it('groups account, security, email and appearance sections', async () => {
    const wrapper = await mountPage()

    expect(headingText(wrapper)).toEqual(['Account', 'Security', 'Email', 'Language', 'Appearance'])
    expect(wrapper.text()).toContain('learner@example.test')
    expect(wrapper.text()).toContain('user')
    expect(wrapper.find('#profile-username').exists()).toBe(true)
    expect(wrapper.find('#profile-current-password').exists()).toBe(true)
    expect(wrapper.find('input[type="radio"]').exists()).toBe(true)
  })

  it('updates the username through the real contract', async () => {
    updateMeMock.mockResolvedValue(account({ username: 'renamed' }))
    const wrapper = await mountPage()

    await wrapper.get('#profile-username').setValue('renamed')
    await submitFormWith(wrapper, 'Save username')

    expect(updateMeMock).toHaveBeenCalledWith({ username: 'renamed' })
    expect(refreshUser).toHaveBeenCalled()
    expect(wrapper.text()).toContain('Username updated.')
  })

  it('keeps password change signing out every session', async () => {
    changePasswordMock.mockResolvedValue(undefined)
    const wrapper = await mountPage()

    await wrapper.get('#profile-current-password').setValue('current-secret')
    await wrapper.get('#profile-new-password').setValue('next-secret-1')
    await wrapper.get('#profile-confirm-password').setValue('next-secret-1')
    await submitFormWith(wrapper, 'Change password')

    expect(changePasswordMock).toHaveBeenCalledWith({
      currentPassword: 'current-secret',
      newPassword: 'next-secret-1',
    })
    expect(forgetSession).toHaveBeenCalledTimes(1)
    expect(replace).toHaveBeenCalledWith({ name: 'sign-in', query: { notice: 'password-changed' } })
    // Neither password is persisted anywhere.
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('secret')
  })

  it('does not change the password when confirmation differs', async () => {
    const wrapper = await mountPage()

    await wrapper.get('#profile-current-password').setValue('current-secret')
    await wrapper.get('#profile-new-password').setValue('next-secret-1')
    await wrapper.get('#profile-confirm-password').setValue('other-secret-1')
    await submitFormWith(wrapper, 'Change password')

    expect(changePasswordMock).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('The passwords do not match.')
  })
})

describe('ProfilePage email verification', () => {
  it('repeats the real accepted response without claiming the mail was sent', async () => {
    requestVerificationMock.mockResolvedValue({ status: 'accepted', message: 'Verification email queued' })
    const wrapper = await mountPage()

    await submitFormWith(wrapper, 'Resend verification email')

    const text = wrapper.text()
    expect(text).toContain('Verification email queued')
    expect(text).toContain('once delivery completes')
    expect(text.toLowerCase()).not.toContain('email sent')
  })

  it('uses neutral wording when the accepted response carries no message', async () => {
    requestVerificationMock.mockResolvedValue({ status: 'accepted' })
    const wrapper = await mountPage()

    await submitFormWith(wrapper, 'Resend verification email')

    expect(wrapper.text()).toContain('Verification email requested.')
    expect(wrapper.text().toLowerCase()).not.toContain('sent')
  })

  it('shows no resend action for a verified address', async () => {
    sessionState.user = account({ emailVerified: true })
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Verified')
    expect(wrapper.findAll('button').some((button) => button.text() === 'Resend verification email')).toBe(false)
  })
})

describe('ProfilePage appearance', () => {
  it('persists a selected theme locally', async () => {
    const wrapper = await mountPage()
    const graphite = wrapper.findAll('input[type="radio"]').find(
      (input) => (input.element as HTMLInputElement).value === 'graphite',
    )!

    await graphite.setValue()

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('graphite')
    expect(document.documentElement.dataset.theme).toBe('graphite')
  })
})
