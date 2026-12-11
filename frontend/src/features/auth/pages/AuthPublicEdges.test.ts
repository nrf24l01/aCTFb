import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import ConfirmEmailPage from './ConfirmEmailPage.vue'
import RegisterPage from './RegisterPage.vue'

vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('@/features/auth/session', () => ({ useSession: () => ({ signUp: vi.fn() }) }))
vi.mock('@/features/auth/api/auth', () => ({ confirmEmailVerification: vi.fn() }))
const options = { global: { stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } }

it('explains a missing verification link and offers the actual profile recovery route', () => {
  const wrapper = mount(ConfirmEmailPage, options)
  expect(wrapper.text()).toContain('Verification link is incomplete')
  expect(wrapper.get('a[href="/profile"]').text()).toContain('Request another link')
})

it('describes the real registration workflow without hypothetical deployment prose', () => {
  const wrapper = mount(RegisterPage, options)
  expect(wrapper.text()).not.toContain('If this deployment')
  expect(wrapper.text()).toContain('Profile')
})
