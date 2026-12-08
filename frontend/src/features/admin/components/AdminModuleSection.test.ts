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

function page(items: AdminTask[], total = items.length) {
  return { items, total, limit: 100, offset: 0 }
}

const mounted: Array<{ unmount: () => void }> = []

function mountSection(props: Record<string, unknown> = {}) {
  const wrapper = mount(AdminModuleSection, {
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
  mounted.push(wrapper)
  return wrapper
}

function rowMenuTrigger(taskUuid: string) {
  return document.querySelector<HTMLElement>(
    `[data-slot="studio-task-table"] [data-studio-task-menu="${taskUuid}"]`,
  )
}

/** Opens the real portaled DropdownMenu for one row. */
async function openRowMenu(taskUuid: string) {
  const trigger = rowMenuTrigger(taskUuid)
  expect(trigger).not.toBeNull()
  trigger!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, ctrlKey: false }))
  trigger!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))
  trigger!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
}

async function chooseMenuItem(label: string) {
  const item = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (entry) => entry.textContent?.trim() === label,
  )
  expect(item, `menu item ${label}`).toBeTruthy()
  item!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  await flushPromises()
}

beforeEach(() => {
  listAdminTasks.mockReset()
  updateTask.mockReset()
  deleteTask.mockReset()
  updateTask.mockResolvedValue(task())
  deleteTask.mockResolvedValue(undefined)
})

afterEach(() => {
  mounted.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})

describe('AdminModuleSection dense desktop table', () => {
  it('links the module title to its editor and keeps the server task order', async () => {
    listAdminTasks.mockResolvedValue(
      page([
        task({ uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'First' }),
        task({ uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Second' }),
      ]),
    )
    const wrapper = mountSection()
    await flushPromises()

    const headingLink = wrapper.get('h2 a')
    expect(headingLink.text()).toBe('Workspace FLAG')
    expect(headingLink.attributes('data-to')).toBe(
      JSON.stringify(`/admin/boards/${boardUuid}/modules/${moduleUuid}/edit`),
    )

    const rows = wrapper.findAll('[data-slot="studio-task-table"] tbody tr')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('First')
    expect(rows[0].get('a').attributes('data-to')).toContain(
      `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/edit`,
    )
    // The row itself has exactly one action control: the ellipsis menu.
    const rowButtons = rows[0].findAll('button')
    expect(rowButtons).toHaveLength(1)
    expect(rowButtons[0].attributes('aria-label')).toBe('More actions for First')
    expect(rowButtons[0].attributes('aria-haspopup')).toBe('menu')
  })

  it('shows state as text plus icon and never a raw enum or a badge wall', async () => {
    listAdminTasks.mockResolvedValue(page([task(), task({ uuid: 'draft-1', title: 'Draft', visible: false })]))
    const wrapper = mountSection()
    await flushPromises()

    const rows = wrapper.findAll('[data-slot="studio-task-table"] tbody tr')
    expect(rows[0].text()).toContain('Published')
    expect(rows[1].text()).toContain('Draft')
    expect(rows[0].find('svg').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('AVAILABLE')
    expect(wrapper.findAll('[data-slot="studio-task-table"] tbody tr')[0].html()).not.toContain('variant="outline"')
    // Points stay right aligned and tabular.
    expect(rows[0].text()).toContain('50')
  })

  it('renders the same rows as a phone list with a 44px menu target', async () => {
    listAdminTasks.mockResolvedValue(page([task({ title: 'A very long task title that has to wrap' })]))
    const wrapper = mountSection()
    await flushPromises()

    const list = wrapper.get('[data-slot="studio-task-list"]')
    expect(list.findAll('li')).toHaveLength(1)
    const item = list.get('li')
    expect(item.text()).toContain('A very long task title that has to wrap')
    expect(item.text()).toContain('web · 50 points · Published')
    expect(item.get('a').attributes('data-to')).toContain('/tasks/44444444-4444-4444-8444-444444444444/edit')
    const menu = item.get('button')
    expect(menu.attributes('aria-label')).toBe('More actions for A very long task title that has to wrap')
    expect(menu.classes()).toContain('size-11')
  })

  it('keeps the module actions menu contextual and only for deletion', async () => {
    listAdminTasks.mockResolvedValue(page([]))
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.text()).not.toContain('Delete module')
    const trigger = wrapper.get('button[aria-label="Module actions"]')
    trigger.element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    trigger.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    await chooseMenuItem('Delete module…')
    expect(wrapper.emitted('delete-module')).toHaveLength(1)
  })
})

describe('AdminModuleSection search, filters and paging', () => {
  const many = Array.from({ length: 60 }, (_, index) =>
    task({
      uuid: `task-${index}`,
      title: `Task ${index}`,
      category: index % 2 === 0 ? 'web' : 'pwn',
      visible: index % 2 === 0,
    }),
  )

  it('composes search, category and publication filters with a visible result count', async () => {
    listAdminTasks.mockResolvedValue(page(many))
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.text()).toContain('60 tasks')
    await wrapper.get('#studio-task-search').setValue('Task 1')
    await flushPromises()

    const search = wrapper.get('#studio-task-category')
    await search.setValue('web')
    await wrapper.get('#studio-task-state').setValue('PUBLISHED')
    await flushPromises()

    // 11 titles match "Task 1"; 5 of those are published web tasks.
    expect(wrapper.get('[data-test="studio-result-count"]').text()).toBe('5 of 60 tasks')
    expect(wrapper.findAll('[data-slot="studio-task-table"] tbody tr')).toHaveLength(5)

    await wrapper.findAll('button').find((button) => button.text() === 'Clear filters')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="studio-result-count"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('60 tasks')
  })

  it('distinguishes an empty module from a filtered empty result', async () => {
    listAdminTasks.mockResolvedValue(page([]))
    const empty = mountSection()
    await flushPromises()
    expect(empty.text()).toContain('No tasks in this module')

    listAdminTasks.mockResolvedValue(page([task()]))
    const filtered = mountSection()
    await flushPromises()
    await filtered.get('#studio-task-search').setValue('nothing matches this')
    await flushPromises()
    expect(filtered.text()).toContain('No tasks match these filters')
  })

  it('pages the filtered set with real bounds instead of rendering every row', async () => {
    listAdminTasks.mockResolvedValue(page(many))
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.findAll('[data-slot="studio-task-table"] tbody tr')).toHaveLength(50)
    expect(wrapper.text()).toContain('1–50 of 60 tasks')

    await wrapper.findAll('button').find((button) => button.text() === 'Next')!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-slot="studio-task-table"] tbody tr')).toHaveLength(10)
    expect(wrapper.text()).toContain('51–60 of 60 tasks')
  })

  it('reads every server page so tasks beyond the first page stay reachable', async () => {
    listAdminTasks
      .mockResolvedValueOnce({ items: many.slice(0, 50), total: 60, limit: 100, offset: 0 })
      .mockResolvedValueOnce({ items: many.slice(50), total: 60, limit: 100, offset: 50 })
    const wrapper = mountSection()
    await flushPromises()

    expect(listAdminTasks).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('60 tasks')
  })
})

describe('AdminModuleSection publication and deletion', () => {
  it('publishes only after a known-consequence confirmation and reads the row back from the server', async () => {
    listAdminTasks.mockResolvedValue(page([task({ visible: false })]))
    updateTask.mockResolvedValue(task({ visible: true, title: 'Basic SELECT' }))
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.get('[data-slot="studio-task-table"] tbody tr').text()).toContain('Draft')
    await openRowMenu('44444444-4444-4444-8444-444444444444')
    await chooseMenuItem('Publish…')

    expect(updateTask).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('becomes visible to participants as soon as its module is available')

    const confirm = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Publish task',
    )
    confirm!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(updateTask).toHaveBeenCalledWith(boardUuid, moduleUuid, '44444444-4444-4444-8444-444444444444', {
      visible: true,
    })
    expect(wrapper.get('[data-slot="studio-task-table"] tbody tr').text()).toContain('Published')
    expect(wrapper.get('[data-test="studio-action-notice"]').text()).toBe('Published “Basic SELECT”.')
    expect(wrapper.emitted('changed')).toHaveLength(1)
    // The list was not re-read: the row came from the authoritative reply.
    expect(listAdminTasks).toHaveBeenCalledTimes(1)
  })

  it('unpublishes through the same confirmed path', async () => {
    listAdminTasks.mockResolvedValue(page([task()]))
    updateTask.mockResolvedValue(task({ visible: false }))
    const wrapper = mountSection()
    await flushPromises()

    await openRowMenu('44444444-4444-4444-8444-444444444444')
    await chooseMenuItem('Unpublish…')
    expect(document.body.textContent).toContain('is hidden from participants')
    Array.from(document.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Unpublish task')!
      .dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(updateTask).toHaveBeenCalledWith(boardUuid, moduleUuid, '44444444-4444-4444-8444-444444444444', {
      visible: false,
    })
    expect(wrapper.get('[data-slot="studio-task-table"] tbody tr').text()).toContain('Draft')
  })

  it('keeps the row, the filters and a local error when publish fails', async () => {
    listAdminTasks.mockResolvedValue(page([task({ visible: false })]))
    updateTask.mockRejectedValue(new Error('server refused'))
    const wrapper = mountSection()
    await flushPromises()

    await wrapper.get('#studio-task-state').setValue('DRAFT')
    await flushPromises()
    await openRowMenu('44444444-4444-4444-8444-444444444444')
    await chooseMenuItem('Publish…')
    Array.from(document.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Publish task')!
      .dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(wrapper.text()).toContain('Could not change task')
    expect(wrapper.get('[data-slot="studio-task-table"] tbody tr').text()).toContain('Draft')
    expect((wrapper.get('#studio-task-state').element as HTMLSelectElement).value).toBe('DRAFT')
    expect(wrapper.find('[data-test="studio-action-notice"]').exists()).toBe(false)
    expect(wrapper.emitted('changed')).toBeUndefined()
  })

  it('cancelling the confirmation never calls the server', async () => {
    listAdminTasks.mockResolvedValue(page([task({ visible: false })]))
    const wrapper = mountSection()
    await flushPromises()

    await openRowMenu('44444444-4444-4444-8444-444444444444')
    await chooseMenuItem('Publish…')
    Array.from(document.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Cancel')!
      .dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(updateTask).not.toHaveBeenCalled()
    expect(wrapper.get('[data-slot="studio-task-table"] tbody tr').text()).toContain('Draft')
  })

  it('deletes only after confirmation and drops the row without refetching', async () => {
    listAdminTasks.mockResolvedValue(page([task()]))
    const wrapper = mountSection()
    await flushPromises()

    await openRowMenu('44444444-4444-4444-8444-444444444444')
    await chooseMenuItem('Delete task…')
    expect(document.body.textContent).toContain('This cannot be undone.')
    expect(deleteTask).not.toHaveBeenCalled()

    Array.from(document.querySelectorAll('button'))
      .find((button) => button.textContent?.trim() === 'Delete task')!
      .dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(deleteTask).toHaveBeenCalledWith(boardUuid, moduleUuid, '44444444-4444-4444-8444-444444444444')
    expect(wrapper.find('[data-slot="studio-task-table"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('No tasks in this module')
    expect(wrapper.get('[data-test="studio-action-notice"]').text()).toBe('Deleted “Basic SELECT”.')
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(listAdminTasks).toHaveBeenCalledTimes(1)
  })
})

describe('AdminModuleSection capability boundaries', () => {
  it('hides authoring controls but keeps the reader link for a read-only scope', async () => {
    listAdminTasks.mockResolvedValue(page([task()]))
    const wrapper = mountSection({
      canManageTasks: false,
      canEditModule: false,
      canDeleteModule: false,
    })
    await flushPromises()

    expect(wrapper.findAll('a').some((link) => link.text() === 'New task')).toBe(false)
    expect(wrapper.find('button[aria-label="Module actions"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="More actions for Basic SELECT"]').exists()).toBe(false)
    expect(wrapper.get('[data-slot="studio-task-table"] tbody tr a').attributes('data-to')).toContain(
      '/tasks/44444444-4444-4444-8444-444444444444/edit',
    )
    // No title link to the module editor without module.update.
    expect(wrapper.find('h2 a').exists()).toBe(false)
  })

  it('does not read tasks for a native ATTACK_DEFENSE module', async () => {
    const wrapper = mountSection({
      module: { ...module, type: 'ATTACK_DEFENSE', allowedTaskTypes: [] },
    })
    await flushPromises()

    expect(listAdminTasks).not.toHaveBeenCalled()
    expect(wrapper.find('[data-slot="studio-task-table"]').exists()).toBe(false)
    expect(wrapper.find('[data-slot="studio-task-list"]').exists()).toBe(false)
  })

  it('offers retry instead of an empty table when the first read fails', async () => {
    listAdminTasks.mockRejectedValueOnce(new Error('network down'))
    const wrapper = mountSection()
    await flushPromises()

    expect(wrapper.text()).toContain('Could not load tasks')
    listAdminTasks.mockResolvedValueOnce(page([task()]))
    await wrapper.findAll('button').find((button) => button.text() === 'Retry')!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-slot="studio-task-table"] tbody tr')).toHaveLength(1)
  })

  it('keeps usable rows and reports a stale refresh failure', async () => {
    listAdminTasks.mockResolvedValueOnce(page([task()]))
    const wrapper = mountSection()
    await flushPromises()

    listAdminTasks.mockRejectedValueOnce(new Error('network down'))
    const search = wrapper.get('#studio-task-search')
    await search.setValue('Basic')
    // The client filter applies at once; the server read is debounced.
    await new Promise((resolve) => setTimeout(resolve, 320))
    await flushPromises()

    expect(wrapper.text()).toContain('Could not refresh tasks')
    expect(wrapper.findAll('[data-slot="studio-task-table"] tbody tr')).toHaveLength(1)
  })
})
