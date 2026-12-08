import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ParticipantHeader from './ParticipantHeader.vue'
import { boardsApi } from '@/features/boards/api/boards'

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: { getBoard: vi.fn(), listModules: vi.fn(), listBoards: vi.fn() },
}))

beforeEach(() => {
  vi.mocked(boardsApi.listBoards).mockResolvedValue({
    items: [{ uuid: 'b', name: 'Private training', joined: true }],
    total: 1, limit: 100, offset: 0,
  } as Awaited<ReturnType<typeof boardsApi.listBoards>>)
  vi.mocked(boardsApi.getBoard).mockResolvedValue({
    uuid: 'b', name: 'Private training', rating: { visibility: 'HIDDEN' },
  } as Awaited<ReturnType<typeof boardsApi.getBoard>>)
  vi.mocked(boardsApi.listModules).mockResolvedValue({
    items: [{ uuid: 'm', name: 'SQL injection', type: 'TASKS' }],
    total: 1, limit: 100, offset: 0,
  } as Awaited<ReturnType<typeof boardsApi.listModules>>)
})

it('shows only authorized context and omits the hidden scoreboard', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/boards/:boardUuid/modules/:moduleUuid', component: { template: '<div />' } },
      { path: '/boards/:boardUuid?', component: { template: '<div />' } },
    ],
  })
  await router.push('/boards/b/modules/m')
  const wrapper = mount(ParticipantHeader, { props: { authenticated: true }, global: { plugins: [router] } })
  await flushPromises()
  expect(wrapper.text()).toContain('Private training')
  expect(wrapper.text()).toContain('SQL injection')
  expect(wrapper.find('[aria-label="Switch board"]').exists()).toBe(true)
  expect(wrapper.text()).not.toContain('Scoreboard')
  expect(wrapper.emitted('context')?.at(-1)?.[0]).toMatchObject({ uuid: 'b' })
  await wrapper.setProps({ authenticated: false })
  await flushPromises()
  expect(wrapper.text()).not.toContain('Private training')
  expect(wrapper.text()).not.toContain('SQL injection')
  expect(wrapper.emitted('context')?.at(-1)).toEqual([null])
  wrapper.unmount()
})

it('clears private context immediately when account identity changes, even while still authenticated', async () => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/boards/:boardUuid/modules/:moduleUuid', component: { template: '<div />' } }],
  })
  await router.push('/boards/b/modules/m')
  const wrapper = mount(ParticipantHeader, {
    props: { authenticated: true, principalUuid: 'alice' }, global: { plugins: [router] },
  })
  await flushPromises()
  vi.mocked(boardsApi.getBoard).mockImplementationOnce(() => new Promise(() => {}))
  vi.mocked(boardsApi.listBoards).mockResolvedValueOnce({ items: [], total: 0, limit: 100, offset: 0 })
  await wrapper.setProps({ principalUuid: 'bob' })
  expect(wrapper.text()).not.toContain('Private training')
  expect(wrapper.text()).not.toContain('SQL injection')
  expect(wrapper.emitted('context')?.at(-1)).toEqual([null])
  wrapper.unmount()
})
