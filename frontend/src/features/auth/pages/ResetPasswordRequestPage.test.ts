import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ResetPasswordRequestPage from './ResetPasswordRequestPage.vue'
import { requestPasswordReset } from '@/features/auth/api/auth'

vi.mock('@/features/auth/api/auth', () => ({
  requestPasswordReset: vi.fn(),
}))

const requestReset = vi.mocked(requestPasswordReset)

async function mountPage() {
  const wrapper = mount(ResetPasswordRequestPage)
  await flushPromises()
  return wrapper
}

async function submitEmail(wrapper: ReturnType<typeof mount>, email: string) {
  await wrapper.get('#reset-email').setValue(email)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
}

beforeEach(() => {
  requestReset.mockReset()
})

describe('ResetPasswordRequestPage', () => {
  it('shows the real accepted response and hides the form', async () => {
    requestReset.mockResolvedValue({
      status: 'accepted',
      message: 'If the account exists, a password reset email has been sent.',
    })
    const wrapper = await mountPage()

    await submitEmail(wrapper, 'learner@example.test')

    expect(requestReset).toHaveBeenCalledWith({ email: 'learner@example.test' })
    expect(wrapper.text()).toContain('If the account exists, a password reset email has been sent.')
    expect(wrapper.find('form').exists()).toBe(false)
  })

  it('keeps neutral anti-enumeration wording when the response has no message', async () => {
    requestReset.mockResolvedValue({ status: 'accepted' })
    const wrapper = await mountPage()

    await submitEmail(wrapper, 'unknown@example.test')

    expect(wrapper.text()).toContain('If an account exists for that address')
    expect(wrapper.text()).toContain('The response is the same for every address.')
  })

  it('validates the address locally before calling the API', async () => {
    const wrapper = await mountPage()

    await submitEmail(wrapper, 'not-an-email')

    expect(requestReset).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Enter a valid email address.')
  })

  it('reports a transport failure without pretending the request succeeded', async () => {
    requestReset.mockRejectedValue(new Error('offline'))
    const wrapper = await mountPage()

    await submitEmail(wrapper, 'learner@example.test')

    expect(wrapper.text()).toContain('Could not request a reset')
    expect(wrapper.text()).toContain('offline')
    expect(wrapper.find('form').exists()).toBe(true)
  })
})
