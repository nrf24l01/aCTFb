import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminUsersPage from '@/features/admin/pages/AdminUsersPage.vue'
import { ApiError } from '@/shared/api/errors'
import type { AccessGroup, AdminUser } from '@/shared/types/api'

const listUsers = vi.fn()
const listGroups = vi.fn()
const createUser = vi.fn()
const updateUser = vi.fn()

vi.mock('@/features/access/api', () => ({
  accessApi: {
    listUsers: (...args: unknown[]) => listUsers(...args),
    listGroups: (...args: unknown[]) => listGroups(...args),
    createUser: (...args: unknown[]) => createUser(...args),
    updateUser: (...args: unknown[]) => updateUser(...args),
  },
}))

const roles = { value: ['admin'] }
vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { uuid: 'admin', roles: roles.value } } }),
}))

const staffGroup: AccessGroup = { uuid: 'g1', name: 'Staff', usersCount: 1 }
const studentGroup: AccessGroup = { uuid: 'g2', name: 'Students', usersCount: 3 }

const adminUser: AdminUser = {
  uuid: 'u1',
  email: 'admin@example.test',
  username: 'ada',
  roles: ['user', 'admin'],
  accessGroups: [{ uuid: 'g1', name: 'Staff' }],
  emailVerified: true,
  disabled: false,
  createdAt: '2026-11-01T09:00:00Z',
  updatedAt: '2026-11-02T09:00:00Z',
}

const plainUser: AdminUser = {
  ...adminUser,
  uuid: 'u2',
  email: 'student@example.test',
  username: 'sam',
  roles: ['user'],
  accessGroups: [],
  emailVerified: false,
  disabled: true,
}

function dialogForm(): HTMLFormElement {
  const form = document.querySelector('[role="dialog"] form')
  if (!form) throw new Error('dialog form not found')
  return form as HTMLFormElement
}

function setInput(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement | null
  if (!input) throw new Error(`input ${id} not found`)
  new DOMWrapper(input).setValue(value)
}

function clickButton(label: string, scope: ParentNode = document) {
  const button = Array.from(scope.querySelectorAll('button')).find((item) =>
    item.textContent?.includes(label),
  )
  if (!button) throw new Error(`button ${label} not found`)
  button.dispatchEvent(new Event('click', { bubbles: true }))
}

function toggleGroup(name: string) {
  const label = Array.from(document.querySelectorAll('[role="dialog"] label')).find((item) =>
    item.textContent?.includes(name),
  )
  const checkbox = label?.querySelector('[role="checkbox"]')
  if (!checkbox) throw new Error(`group checkbox ${name} not found`)
  checkbox.dispatchEvent(new Event('click', { bubbles: true }))
}

async function mountPage() {
  const wrapper = mount(AdminUsersPage, { attachTo: document.body })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  listUsers.mockReset().mockResolvedValue({ items: [adminUser, plainUser], limit: 100, offset: 0, total: 2 })
  listGroups.mockReset().mockResolvedValue({ items: [staffGroup, studentGroup], limit: 100, offset: 0, total: 2 })
  createUser.mockReset().mockResolvedValue(adminUser)
  updateUser.mockReset().mockResolvedValue(adminUser)
  roles.value = ['admin']
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminUsersPage operator list', () => {
  it('provides a real mobile list with account metadata and reachable edit actions', async () => {
    const wrapper = await mountPage()
    const list = wrapper.get('[data-slot="users-compact"]')
    expect(list.findAll('li')).toHaveLength(2)
    expect(list.text()).toContain('admin@example.test')
    expect(list.text()).toContain('Global admin')
    expect(list.text()).toContain('Disabled')
    await list.get('button[aria-label="Edit sam"]').trigger('click')
    await flushPromises()
    expect((document.getElementById('admin-user-username') as HTMLInputElement).value).toBe('sam')
    wrapper.unmount()
  })

  it('loads later users through the bounded offset contract', async () => {
    listUsers.mockImplementation(async (_limit, offset) => offset
      ? { items: [plainUser], total: 101, limit: 100, offset: 100 }
      : { items: Array.from({ length: 100 }, (_, i) => ({ ...adminUser, uuid: `u-${i}` })), total: 101, limit: 100, offset: 0 })
    const wrapper = await mountPage()
    clickButton('Load more users')
    await flushPromises()
    expect(listUsers).toHaveBeenLastCalledWith(100, 100, '')
    expect(wrapper.text()).toContain('student@example.test')
    wrapper.unmount()
  })
  it('keeps account identity, human role labels and status in one compact table', async () => {
    const wrapper = await mountPage()

    const text = wrapper.text()
    expect(text).toContain('ada')
    expect(text).toContain('admin@example.test')
    expect(text).toContain('Global admin')
    expect(text).toContain('User')
    expect(text).not.toContain('user, admin')
    expect(text).toContain('Email verified')
    expect(text).toContain('Email unverified')
    expect(text).toContain('Disabled')
    expect(wrapper.find('[data-slot="table-container"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('searches through the real paged contract and keeps Refresh out of the action group', async () => {
    const wrapper = await mountPage()
    await wrapper.get('input[aria-label="Search users"]').setValue(' ada ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(listUsers).toHaveBeenLastCalledWith(100, 0, 'ada')
    expect(wrapper.text()).not.toContain('Refresh')
    wrapper.unmount()
  })

  it('creates a global admin with the real role and access-group payload', async () => {
    const wrapper = await mountPage()
    clickButton('New user')
    await flushPromises()

    setInput('admin-user-email', 'new@example.test')
    setInput('admin-user-username', 'new-admin')
    setInput('admin-user-password', 'initial-secret')
    await flushPromises()
    toggleGroup('Staff')
    toggleGroup('Global admin')
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()
    expect(createUser).toHaveBeenCalledTimes(1)
    expect(createUser.mock.calls[0][0]).toMatchObject({
      email: 'new@example.test',
      username: 'new-admin',
      password: 'initial-secret',
      roles: ['user', 'admin'],
      accessGroupUuids: ['g1'],
      emailVerified: false,
      disabled: false,
    })
    expect(listUsers).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('edits privileges and membership without exposing or sending a password', async () => {
    const wrapper = await mountPage()
    clickButton('Edit')
    await flushPromises()

    expect(document.getElementById('admin-user-password')).toBeNull()
    toggleGroup('Students')
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    expect(updateUser).toHaveBeenCalledTimes(1)
    const [uuid, body] = updateUser.mock.calls[0] as [string, Record<string, unknown>]
    expect(uuid).toBe('u1')
    expect(body.roles).toEqual(['user', 'admin'])
    expect(body.accessGroupUuids).toEqual(['g1', 'g2'])
    expect(body).not.toHaveProperty('password')
    wrapper.unmount()
  })

  it('states the last-admin server protection and surfaces the real refusal', async () => {
    const refusal = new ApiError(409, {
      code: 'CONFLICT',
      message: 'At least one enabled global admin is required',
      path: '/api/v2/admin/users/u1',
      timestamp: '2026-12-07T09:00:00Z',
      traceId: 'trace-last-admin',
    })
    updateUser.mockRejectedValue(refusal)
    const wrapper = await mountPage()
    clickButton('Edit')
    await flushPromises()

    expect(document.body.textContent).toContain('last enabled global admin')
    toggleGroup('Global admin')
    dialogForm().dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await flushPromises()

    // The envelope's server prose is not UI copy: the localized fallback and
    // the real support reference are shown instead.
    expect(document.body.textContent).toContain('Something went wrong. Try again.')
    expect(document.body.textContent).not.toContain('At least one enabled global admin is required')
    expect(document.body.textContent).toContain('trace-last-admin')
    wrapper.unmount()
  })

  it('reports a failed group search instead of claiming no groups exist', async () => {
    listGroups.mockRejectedValue(
      new ApiError(500, {
        code: 'INTERNAL_ERROR',
        message: 'Group directory unavailable',
        path: '/api/v2/admin/access-groups',
        timestamp: '2026-12-07T09:00:00Z',
        traceId: 'trace-groups',
      }),
    )
    const wrapper = await mountPage()
    clickButton('New user')
    await flushPromises()

    expect(document.body.textContent).toContain('Could not load access groups')
    expect(document.body.textContent).not.toContain('No access groups exist yet.')
    wrapper.unmount()
  })

  it('keeps non-admins out of the directory call', async () => {
    roles.value = ['user']
    const wrapper = await mountPage()

    expect(listUsers).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Administrator access required')
    wrapper.unmount()
  })
})
