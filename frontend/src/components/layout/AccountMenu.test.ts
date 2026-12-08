import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import AccountMenu from './AccountMenu.vue'

afterEach(() => { document.body.innerHTML = '' })

it('provides keyboard-accessible account destinations without inventing Studio permissions', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:path(.*)', component: { template: '<div />' } }],
  })
  await router.push('/boards')
  const wrapper = mount(AccountMenu, {
    props: { username: 'Learner', platformAdmin: false },
    attachTo: document.body, global: { plugins: [router] },
  })
  const trigger = wrapper.get('button[aria-label="Account menu"]')
  await trigger.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(document.body.textContent).toContain('Profile')
  expect(document.body.textContent).toContain('Appearance')
  expect(document.body.textContent).not.toContain('Board Studio')
  expect(document.body.textContent).not.toContain('Platform administration')
  expect(document.querySelector('[role="menu"]')).not.toBeNull()
  wrapper.unmount()
})
