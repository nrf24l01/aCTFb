import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'
import AdminBoardsPage from './AdminBoardsPage.vue'
import { boardsApi } from '@/features/boards/api/boards'

vi.mock('vue-router', () => ({ useRoute: () => ({ query: {} }) }))
vi.mock('@/features/auth/session', () => ({ useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'admin', roles: ['admin'] } } }) }))
vi.mock('@/features/boards/api/boards', () => ({ boardsApi: { listAdminBoards: vi.fn() } }))
vi.mock('@/features/admin/components/BoardSettingsDialog.vue', () => ({ default: { template: '<div />' } }))

beforeEach(() => {
  vi.mocked(boardsApi.listAdminBoards).mockResolvedValue({ items: [], total: 0, limit: 50, offset: 0 })
})

it('searches through the real paged list contract and keeps Refresh out of the action group', async () => {
  const wrapper = mount(AdminBoardsPage, { global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } } })
  await flushPromises()
  await wrapper.get('input[aria-label="Search boards"]').setValue('Web security')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(boardsApi.listAdminBoards).toHaveBeenLastCalledWith({ limit: 50, offset: 0, query: 'Web security' })
  expect(wrapper.text()).not.toContain('Refresh')
  expect(wrapper.text()).not.toContain('private individual')
  wrapper.unmount()
})
