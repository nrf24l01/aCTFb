import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminModuleSection from '@/features/admin/components/AdminModuleSection.vue'
import { boardsApi } from '@/features/boards/api/boards'
import type { AdminModule, AdminTask } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'
const moduleUuid = '33333333-3333-4333-8333-333333333333'

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    listAdminTasks: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
    getAdminTask: vi.fn(),
  },
}))

vi.mock('@/features/files/api', () => ({
  filesApi: {
    adminPresignTaskAttachment: vi.fn(),
    adminCompleteTaskAttachment: vi.fn(),
    adminDeleteTaskAttachment: vi.fn(),
    adminDownloadTaskAttachment: vi.fn(),
  },
}))

const listAdminTasks = vi.mocked(boardsApi.listAdminTasks)
const updateTask = vi.mocked(boardsApi.updateTask)
const deleteTask = vi.mocked(boardsApi.deleteTask)

const module: AdminModule = {
  uuid: moduleUuid,
  boardUuid,
  name: 'Workspace FLAG',
  type: 'TASKS',
  allowedTaskTypes: ['FLAG'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 0,
  description: 'Flag tasks',
  enabled: true,
  taskInstanceSettings: null,
}

function task(overrides: Partial<AdminTask> = {}): AdminTask {
  return {
    uuid: '44444444-4444-4444-8444-444444444444',
    moduleUuid,
    type: 'FLAG',
    title: 'Basic SELECT',
    category: 'web',
    description: '',
    points: 50,
    status: 'AVAILABLE',
    solved: false,
    instanceRequired: false,
    attachments: [],
    submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
    instance: { required: false, status: 'NOT_CREATED', canStart: false },
    visible: true,
    answerConfiguration: { configured: true, acceptedAnswersCount: 2 },
    instanceConfig: { enabled: false },
    ...overrides,
  }
}

function mountSection(props: Record<string, unknown> = {}) {
  return mount(AdminModuleSection, {
    props: {
      boardUuid,
      module,
      canEditModule: true,
      canDeleteModule: true,
      canManageTasks: true,
      ...props,
    },
    attachTo: document.body,
    global: {
      stubs: {
        RouterLink: {
          props: ['to'],
          template: '<a :data-to="JSON.stringify(to)"><slot /></a>',
        },
      },
    },
  })
}

beforeEach(() => {
  listAdminTasks.mockReset()
  updateTask.mockReset()
  deleteTask.mockReset()
  updateTask.mockResolvedValue(task())
  deleteTask.mockResolvedValue(undefined)
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminModuleSection selected-module detail', () => {
  it('keeps the server task order and links each row to the dedicated editor route', async () => {
    listAdminTasks.mockResolvedValue({
      items: [task({ uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'First' }),
        task({ uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Second' })],
      total: 2,
      limit: 100,
      offset: 0,
    })
    const wrapper = mountSection()
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows.map((row) => row.text())).toEqual([
      expect.stringContaining('First'),
      expect.stringContaining('Second'),
    ])

    // The row primary action is a route, not a dialog editor.
    const open = rows[0].get('a')
    expect(open.text()).toBe('Open')
    expect(open.attributes('data-to')).toContain(
      `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/edit`,
    )
    expect(rows[0].text()).not.toContain('Edit')

    // Creating a task is the same dedicated route contract.
    const newTask = wrapper.findAll('a').find((link) => link.text() === 'New task')
    expect(newTask?.attributes('data-to')).toContain(`/modules/${moduleUuid}/tasks/new`)

    // A draft row offers publish, never an optimistic visibility flip.
    expect(rows[0].text()).toContain('Live')
    wrapper.unmount()
  })

  it('publishes or hides a task through the real task PATCH, separately from saving', async () => {
    listAdminTasks.mockResolvedValue({ items: [task({ visible: false })], total: 1, limit: 100, offset: 0 })
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.text()).toContain('Draft')
    const publish = wrapper.findAll('button').find((button) => button.text() === 'Publish')
    expect(publish).toBeDefined()
    await publish!.trigger('click')
    await flushPromises()

    expect(updateTask).toHaveBeenCalledWith(
      boardUuid,
      moduleUuid,
      '44444444-4444-4444-8444-444444444444',
      { visible: true },
    )
    wrapper.unmount()
  })

  it('keeps deletion behind a contextual menu instead of a permanent destructive row button', async () => {
    listAdminTasks.mockResolvedValue({ items: [task()], total: 1, limit: 100, offset: 0 })
    const wrapper = mountSection()
    await flushPromises()

    // No destructive control is visible in the row itself.
    const row = wrapper.get('tbody tr')
    expect(row.findAll('button').some((button) => button.text().includes('Delete'))).toBe(false)
    expect(row.html()).not.toContain('bg-destructive')

    await row.get('button[aria-label="More actions for Basic SELECT"]').trigger('click')
    await flushPromises()
    const actions = document.querySelectorAll('[role="dialog"]')
    expect(actions.length).toBeGreaterThan(0)
    const deleteInMenu = Array.from(document.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Delete task…'),
    )
    expect(deleteInMenu).toBeTruthy()

    deleteInMenu!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()
    expect(document.body.textContent).toContain('This cannot be undone.')
    // Still not deleted until the confirmation is confirmed.
    expect(deleteTask).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps destructive module actions in a contextual menu', async () => {
    listAdminTasks.mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 })
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.text()).not.toContain('Delete module')
    await wrapper.get('button[aria-label="Module actions"]').trigger('click')
    await flushPromises()
    const deleteModule = Array.from(document.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Delete module…'),
    )
    expect(deleteModule).toBeTruthy()

    deleteModule!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('delete-module')).toHaveLength(1)
    wrapper.unmount()
  })

  it('hides authoring controls when the scoped permissions deny them', async () => {
    listAdminTasks.mockResolvedValue({ items: [task()], total: 1, limit: 100, offset: 0 })
    const wrapper = mountSection({ canManageTasks: false, canEditModule: false, canDeleteModule: false })
    await flushPromises()

    expect(wrapper.findAll('a').some((link) => link.text() === 'New task')).toBe(false)
    expect(wrapper.findAll('button').some((button) => button.text() === 'Publish')).toBe(false)
    expect(wrapper.find('button[aria-label="Module actions"]').exists()).toBe(false)
    // The row still opens the (server-authorized) reader/editor route.
    expect(wrapper.get('tbody tr a').text()).toBe('Open')
    wrapper.unmount()
  })
})