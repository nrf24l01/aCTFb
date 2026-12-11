import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminAccessGroupsPage from '@/features/admin/pages/AdminAccessGroupsPage.vue'
import { ApiError } from '@/shared/api/errors'
import type { AccessGroup, UserDirectoryEntry } from '@/shared/types/api'

const listGroups = vi.fn()
const listGroupMembers = vi.fn()
const addGroupMember = vi.fn()
const removeGroupMember = vi.fn()
const createGroup = vi.fn()
const updateGroup = vi.fn()
const deleteGroup = vi.fn()
const searchUsers = vi.fn()

vi.mock('@/features/access/api', () => ({
  accessApi: {
    listGroups: (...args: unknown[]) => listGroups(...args),
    listGroupMembers: (...args: unknown[]) => listGroupMembers(...args),
    addGroupMember: (...args: unknown[]) => addGroupMember(...args),
    removeGroupMember: (...args: unknown[]) => removeGroupMember(...args),
    createGroup: (...args: unknown[]) => createGroup(...args),
    updateGroup: (...args: unknown[]) => updateGroup(...args),
    deleteGroup: (...args: unknown[]) => deleteGroup(...args),
    searchUsers: (...args: unknown[]) => searchUsers(...args),
  },
}))

vi.mock('@/features/access/components/UserPicker.vue', () => ({
  default: {
    props: ['search', 'exclude', 'placeholder', 'label'],
    emits: ['select'],
    template:
      '<button type="button" data-slot="user-picker" @click="$emit(\'select\', { uuid: \'u9\', username: \'zoe\', email: \'zoe@example.test\' })">Add selected user</button>',
  },
}))

const roles = { value: ['admin'] }
vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'admin', roles: roles.value } } }),
}))

const group: AccessGroup = { uuid: 'g1', name: 'Staff', usersCount: 2 }
const member: UserDirectoryEntry = { uuid: 'u1', username: 'ada', email: 'ada@example.test' }

function clickButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent?.includes(label) || item.getAttribute('aria-label')?.includes(label),
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

async function mountPage() {
  const wrapper = mount(AdminAccessGroupsPage, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  listGroups.mockReset().mockResolvedValue({ items: [group], limit: 100, offset: 0, total: 1 })
  listGroupMembers.mockReset().mockResolvedValue({ items: [member], limit: 100, offset: 0, total: 1 })
  addGroupMember.mockReset().mockResolvedValue(undefined)
  removeGroupMember.mockReset().mockResolvedValue(undefined)
  createGroup.mockReset().mockResolvedValue(group)
  updateGroup.mockReset().mockResolvedValue(group)
  deleteGroup.mockReset().mockResolvedValue(undefined)
  searchUsers.mockReset().mockResolvedValue({ items: [], limit: 20, offset: 0, total: 0 })
  roles.value = ['admin']
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminAccessGroupsPage', () => {
  it('offers later access groups instead of silently stopping at the first page', async () => {
    listGroups.mockImplementation(async (_limit, offset) => offset
      ? { items: [{ ...group, uuid: 'last-group', name: 'Later group' }], total: 101, limit: 100, offset: 100 }
      : { items: Array.from({ length: 100 }, (_, i) => ({ ...group, uuid: `group-${i}` })), total: 101, limit: 100, offset: 0 })
    const wrapper = await mountPage()
    clickButton('Load more groups')
    await flushPromises()
    expect(listGroups).toHaveBeenLastCalledWith(100, 100, '')
    expect(wrapper.text()).toContain('Later group')
    wrapper.unmount()
  })
  it('includes members from later server pages', async () => {
    listGroupMembers.mockImplementation(async (_uuid, _limit, offset) => offset
      ? { items: [{ ...member, uuid: 'last', username: 'last-member' }], total: 101, limit: 100, offset: 100 }
      : { items: Array.from({ length: 100 }, (_, i) => ({ ...member, uuid: `member-${i}` })), total: 101, limit: 100, offset: 0 })
    const wrapper = await mountPage()
    clickButton('Members')
    await flushPromises()
    expect(document.body.textContent).toContain('last-member')
    expect(listGroupMembers).toHaveBeenCalledWith('g1', 100, 100)
    wrapper.unmount()
  })
  it('lists groups compactly and searches through the real paged contract', async () => {
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Staff')
    expect(wrapper.text()).toContain('2')
    expect(wrapper.find('[data-slot="table-container"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Refresh')

    await wrapper.get('input[aria-label="Search access groups"]').setValue(' sta ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(listGroups).toHaveBeenLastCalledWith(100, 0, 'sta')
    wrapper.unmount()
  })

  it('adds a member through the searchable picker instead of a raw UUID field', async () => {
    const wrapper = await mountPage()
    clickButton('Members')
    await flushPromises()

    expect(listGroupMembers).toHaveBeenCalledWith('g1', 100)
    const picker = document.querySelector('[data-slot="user-picker"]')
    expect(picker).not.toBeNull()
    expect(document.body.textContent).not.toContain('User UUID')
    picker!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(addGroupMember).toHaveBeenCalledWith('g1', 'u9')
    expect(listGroupMembers).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('confirms member removal before calling the backend', async () => {
    const wrapper = await mountPage()
    clickButton('Members')
    await flushPromises()

    clickButton('Remove', document.querySelector('[role="dialog"]') as ParentNode)
    await flushPromises()
    expect(document.body.textContent).toContain('Remove member')
    expect(removeGroupMember).not.toHaveBeenCalled()

    clickButton('Remove member')
    await flushPromises()
    expect(removeGroupMember).toHaveBeenCalledWith('g1', 'u1')
    wrapper.unmount()
  })

  it('keeps rename and destructive group actions in a contextual dialog', async () => {
    const wrapper = await mountPage()
    expect(wrapper.text()).not.toContain('Delete group')
    clickButton('More actions for Staff')
    await flushPromises()

    expect(document.body.textContent).toContain('Rename group…')
    expect(document.body.textContent).toContain('Delete group…')
    expect(deleteGroup).not.toHaveBeenCalled()

    clickButton('Delete group…')
    await flushPromises()
    expect(document.body.textContent).toContain('The backend refuses while the group is in use by a board.')
    clickButton('Delete group')
    await flushPromises()
    expect(deleteGroup).toHaveBeenCalledWith('g1')
    wrapper.unmount()
  })

  it('renames a group through the small focused dialog', async () => {
    const wrapper = await mountPage()
    clickButton('More actions for Staff')
    await flushPromises()
    clickButton('Rename group…')
    await flushPromises()

    const input = document.getElementById('group-name') as HTMLInputElement
    input.value = 'Operators'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    const form = document.querySelector('[role="dialog"] form') as HTMLFormElement
    form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(updateGroup).toHaveBeenCalledWith('g1', 'Operators')
    wrapper.unmount()
  })

  it('reports forbidden group reads honestly and keeps non-admins out', async () => {
    listGroups.mockRejectedValue(
      new ApiError(403, {
        code: 'FORBIDDEN',
        message: 'Access denied',
        path: '/api/v2/admin/access-groups',
        timestamp: '2026-12-07T09:00:00Z',
        traceId: 'trace-groups',
      }),
    )
    let wrapper = await mountPage()
    expect(wrapper.text()).toContain('Not permitted to manage access groups')
    expect(wrapper.text()).toContain('trace-groups')
    wrapper.unmount()

    listGroups.mockReset().mockResolvedValue({ items: [group], limit: 100, offset: 0, total: 1 })
    roles.value = ['user']
    wrapper = await mountPage()
    expect(listGroups).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Administrator access required')
    wrapper.unmount()
  })
})
