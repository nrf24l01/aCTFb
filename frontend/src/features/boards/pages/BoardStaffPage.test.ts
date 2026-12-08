import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import BoardStaffPage from './BoardStaffPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import type { Board, BoardPermissionsResponse } from '@/shared/types/api'

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: { getBoard: vi.fn(), getMyPermissions: vi.fn(), listModules: vi.fn() },
}))
vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'staff', roles: ['user'] } } }),
}))

const scoped: BoardPermissionsResponse = {
  boardUuid: 'b', roles: [], permissions: [],
  modules: [{ moduleUuid: 'm', roles: ['reviewer'], permissions: ['module.submissions.read'] }],
}

beforeEach(() => {
  vi.mocked(boardsApi.getBoard).mockResolvedValue({ uuid: 'b', name: 'Board', participationMode: 'INDIVIDUAL' } as Board)
  vi.mocked(boardsApi.getMyPermissions).mockResolvedValue(scoped)
  vi.mocked(boardsApi.listModules).mockResolvedValue({ items: [], total: 0, offset: 0, limit: 100 })
})

async function open() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/boards/:boardUuid/staff', component: BoardStaffPage },
      { path: '/boards/:boardUuid', component: { template: '<div />' } },
    ],
  })
  await router.push('/boards/b/staff')
  const wrapper = mount({ template: '<RouterView />' }, {
    global: {
      plugins: [router],
      stubs: {
        ReviewSubmissionsPanel: { template: '<div data-test="review">Assigned submissions</div>' },
        RoleBindingsPanel: { template: '<div data-test="roles">Staff roles</div>' },
        ParticipantsPanel: { template: '<div data-test="participants">Participant membership</div>' },
        AudiencePanel: true, AdminTeamsPanel: true, AuditPanel: true,
      },
    },
  })
  await flushPromises()
  return { wrapper, router }
}

it('allows a module-scoped reader into assigned reviews without granting staff-management controls', async () => {
  const { wrapper } = await open()
  expect(wrapper.find('[data-test="review"]').exists()).toBe(true)
  expect(wrapper.find('[data-test="roles"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('No staff access')
  expect(wrapper.text()).not.toContain('Effective roles:')
  wrapper.unmount()
})

it('loads only the selected authorized work area instead of every management panel', async () => {
  vi.mocked(boardsApi.getMyPermissions).mockResolvedValue({
    ...scoped, permissions: ['board.staff.manage', 'board.participants.manage'],
  })
  const { wrapper } = await open()
  expect(wrapper.find('[data-test="roles"]').exists()).toBe(true)
  expect(wrapper.find('[data-test="participants"]').exists()).toBe(false)
  await wrapper.findAll('button').find((button) => button.text() === 'Participants')!.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(wrapper.find('[data-test="roles"]').exists()).toBe(false)
  expect(wrapper.find('[data-test="participants"]').exists()).toBe(true)
  wrapper.unmount()
})
