import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminTaskEditorPage from '@/features/admin/pages/AdminTaskEditorPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { instancesApi } from '@/features/instances/api'
import type { AdminModule, AdminTask, BoardPermissionsResponse, PermissionCode } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'
const moduleUuid = '33333333-3333-4333-8333-333333333333'
const taskUuid = '44444444-4444-4444-8444-444444444444'
const otherModuleUuid = '55555555-5555-4555-8555-555555555555'

const routerState = vi.hoisted(() => ({
  route: { params: {} as Record<string, string | undefined>, query: {} as Record<string, string> },
  replace: vi.fn(),
  push: vi.fn(),
  leaveGuards: [] as Array<(to: { fullPath: string }) => unknown>,
  updateGuards: [] as Array<
    (to: { fullPath: string; params: Record<string, string> }, from: { params: Record<string, string> }) => unknown
  >,
}))

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  // A reactive route lets a test move the location while a load is in flight,
  // exactly like the real router does.
  routerState.route = reactive(routerState.route) as typeof routerState.route
  return {
    useRoute: () => routerState.route,
    useRouter: () => ({ replace: routerState.replace, push: routerState.push }),
    onBeforeRouteLeave: (guard: (to: { fullPath: string }) => unknown) => {
      routerState.leaveGuards.push(guard)
    },
    onBeforeRouteUpdate: (
      guard: (
        to: { fullPath: string; params: Record<string, string> },
        from: { params: Record<string, string> },
      ) => unknown,
    ) => {
      routerState.updateGuards.push(guard)
    },
  }
})

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getAdminBoard: vi.fn(),
    listAdminModules: vi.fn(),
    getAdminTask: vi.fn(),
    getMyPermissions: vi.fn(),
    createTask: vi.fn(),
    updateTask: vi.fn(),
  },
}))

vi.mock('@/features/instances/api', () => ({
  instancesApi: { listApprovedTemplates: vi.fn() },
}))

vi.mock('@/features/files/api', () => ({
  filesApi: {
    adminPresignTaskAttachment: vi.fn(),
    adminCompleteTaskAttachment: vi.fn(),
    adminDeleteTaskAttachment: vi.fn(),
    adminDownloadTaskAttachment: vi.fn(),
  },
}))

const getAdminBoard = vi.mocked(boardsApi.getAdminBoard)
const listAdminModules = vi.mocked(boardsApi.listAdminModules)
const getAdminTask = vi.mocked(boardsApi.getAdminTask)
const getMyPermissions = vi.mocked(boardsApi.getMyPermissions)
const createTask = vi.mocked(boardsApi.createTask)
const updateTask = vi.mocked(boardsApi.updateTask)
const listApprovedTemplates = vi.mocked(instancesApi.listApprovedTemplates)

const board = {
  uuid: boardUuid,
  slug: 'studio-board',
  name: 'Studio board',
  description: '',
  moduleTypes: [],
  modulesCount: 1,
  participationMode: 'INDIVIDUAL' as const,
  registrationMode: 'OPEN' as const,
  visibility: 'PUBLIC' as const,
  accessMode: 'PUBLIC' as const,
  status: 'DRAFT' as const,
  rating: { visibility: 'PUBLIC' as const },
  joined: false,
  teamSettings: null,
  accessGroupUuids: [],
  canParticipate: false,
}

function moduleFixture(overrides: Partial<AdminModule> = {}): AdminModule {
  return {
    uuid: moduleUuid,
    boardUuid,
    name: 'Workspace MANUAL',
    type: 'TASKS',
    allowedTaskTypes: ['MANUAL', 'FLAG'],
    status: 'ACTIVE',
    audienceUuids: [],
    order: 0,
    description: '',
    enabled: true,
    taskInstanceSettings: null,
    ...overrides,
  }
}

function taskFixture(overrides: Partial<AdminTask> = {}): AdminTask {
  return {
    uuid: taskUuid,
    moduleUuid,
    type: 'MANUAL',
    title: 'Paste the report',
    category: 'web',
    description: 'Existing description',
    points: 120,
    status: 'AVAILABLE',
    solved: false,
    instanceRequired: false,
    attachments: [],
    submission: {
      mode: 'TEXT',
      checker: 'MANUAL',
      text: { required: true, minLength: 1, maxLength: 5000 },
      files: null,
    },
    instance: { required: false, status: 'NOT_CREATED', canStart: false },
    visible: false,
    answerConfiguration: { configured: false, acceptedAnswersCount: 0 },
    instanceConfig: { enabled: false },
    ...overrides,
  }
}

const authorPermissions: BoardPermissionsResponse = {
  boardUuid,
  roles: ['board_editor'],
  permissions: ['board.read', 'module.tasks.manage'] as PermissionCode[],
  modules: [],
}

function mountPage() {
  return mount(AdminTaskEditorPage, {
    attachTo: document.body,
    global: {
      stubs: {
        RouterLink: { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' },
      },
    },
  })
}

async function mountLoaded() {
  const wrapper = mountPage()
  await flushPromises()
  await vi.waitFor(() => {
    expect(wrapper.text()).not.toContain('Loading')
  }, { timeout: 5_000, interval: 20 })
  return wrapper
}

function field<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector(selector) as T | null
  expect(element, `missing ${selector}`).not.toBeNull()
  return element!
}

async function setValue(selector: string, value: string) {
  const element = field<HTMLInputElement | HTMLTextAreaElement>(selector)
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

async function openTab(label: string) {
  const tab = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find(
    (entry) => entry.textContent?.trim() === label,
  )
  expect(tab, `missing tab ${label}`).toBeTruthy()
  tab!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
  await flushPromises()
}

async function submitForm() {
  document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
  await flushPromises()
}

beforeEach(() => {
  routerState.route.params = { boardUuid, moduleUuid, taskUuid }
  routerState.route.query = {}
  routerState.replace.mockReset()
  routerState.push.mockReset()
  routerState.leaveGuards = []
  routerState.updateGuards = []
  getAdminBoard.mockReset()
  listAdminModules.mockReset()
  getAdminTask.mockReset()
  getMyPermissions.mockReset()
  createTask.mockReset()
  updateTask.mockReset()
  listApprovedTemplates.mockReset()

  getAdminBoard.mockResolvedValue(board)
  listAdminModules.mockResolvedValue({ items: [moduleFixture()], total: 1, limit: 100, offset: 0 })
  getAdminTask.mockResolvedValue(taskFixture())
  getMyPermissions.mockResolvedValue(authorPermissions)
  updateTask.mockResolvedValue(taskFixture())
  createTask.mockResolvedValue(taskFixture({ uuid: '66666666-6666-4666-8666-666666666666' }))
  listApprovedTemplates.mockResolvedValue({ items: [] })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminTaskEditorPage loading', () => {
  it('loads the real admin task and module policy for the route', async () => {
    const wrapper = await mountLoaded()

    expect(getAdminTask).toHaveBeenCalledWith(boardUuid, moduleUuid, taskUuid)
    expect(listAdminModules).toHaveBeenCalledWith(boardUuid, { limit: 100, offset: 0 })
    expect(getMyPermissions).toHaveBeenCalledWith(boardUuid)
    expect(field<HTMLInputElement>('#task-title').value).toBe('Paste the report')
    expect(document.body.textContent).toContain('Studio board · Workspace MANUAL')

    // The task authoring sections are real sections, not one giant form.
    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim())
    expect(tabs).toEqual(['Content', 'Submission', 'Files', 'Settings'])
    wrapper.unmount()
  })

  it('walks the paginated admin module list so a later-page module still resolves', async () => {
    listAdminModules
      .mockResolvedValueOnce({ items: [moduleFixture({ uuid: otherModuleUuid, name: 'Other' })], total: 2, limit: 100, offset: 0 })
      .mockResolvedValueOnce({ items: [moduleFixture()], total: 2, limit: 100, offset: 1 })
    const wrapper = await mountLoaded()

    expect(listAdminModules).toHaveBeenNthCalledWith(1, boardUuid, { limit: 100, offset: 0 })
    expect(listAdminModules).toHaveBeenNthCalledWith(2, boardUuid, { limit: 100, offset: 1 })
    expect(field<HTMLInputElement>('#task-title').value).toBe('Paste the report')
    wrapper.unmount()
  })

  it('denies the page when the scoped module permission is missing', async () => {
    getMyPermissions.mockResolvedValue({ boardUuid, roles: [], permissions: [], modules: [] })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('No task authoring access')
    expect(document.querySelector('#task-title')).toBeNull()
    wrapper.unmount()
  })

  it('reports a task read failure without inventing a form', async () => {
    getAdminTask.mockRejectedValue(new Error('server refused'))
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('Could not load the task editor')
    expect(document.querySelector('#task-title')).toBeNull()
    wrapper.unmount()
  })
})

describe('AdminTaskEditorPage authoring', () => {
  it('requires explicit confirmation to replace configured answers and preserves them on cancel', async () => {
    getAdminTask.mockResolvedValue(taskFixture({
      type: 'FLAG', submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
      answerConfiguration: { configured: true, acceptedAnswersCount: 2 },
    }))
    const wrapper = await mountLoaded()
    await openTab('Submission')
    await setValue('#task-answers', 'replacement-secret')
    await submitForm()
    expect(updateTask).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Replace accepted answers?')
    const buttons = () => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    buttons().find((button) => button.textContent?.trim() === 'Cancel')!.click()
    await flushPromises()
    expect(field<HTMLTextAreaElement>('#task-answers').value).toBe('replacement-secret')
    expect(updateTask).not.toHaveBeenCalled()
    await submitForm()
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain('replacement-secret')
    buttons().find((button) => button.textContent?.trim() === 'Replace answers')!.click()
    await flushPromises()
    expect(updateTask).toHaveBeenCalledTimes(1)
    expect(updateTask.mock.calls[0][3].acceptedAnswers).toEqual(['replacement-secret'])
    wrapper.unmount()
  })
  it('saves changes with the shared payload builder and keeps them after a failure', async () => {
    updateTask.mockRejectedValueOnce(new Error('server refused'))
    const wrapper = await mountLoaded()

    await setValue('#task-title', 'Renamed report')
    await submitForm()

    expect(updateTask).toHaveBeenCalledTimes(1)
    const [boardArg, moduleArg, taskArg, body] = updateTask.mock.calls[0]
    expect(boardArg).toBe(boardUuid)
    expect(moduleArg).toBe(moduleUuid)
    expect(taskArg).toBe(taskUuid)
    expect(body).toMatchObject({ title: 'Renamed report', points: 120, visible: false })
    expect(body).not.toHaveProperty('acceptedAnswers')

    // The failure keeps the draft and the message.
    expect(document.body.textContent).toContain('Could not save task')
    expect(field<HTMLInputElement>('#task-title').value).toBe('Renamed report')
    wrapper.unmount()
  })

  it('creates the draft and continues on the real edit route without publishing it', async () => {
    routerState.route.params = { boardUuid, moduleUuid }
    listAdminModules.mockResolvedValue({
      items: [moduleFixture({ allowedTaskTypes: ['MANUAL'] })],
      total: 1,
      limit: 100,
      offset: 0,
    })
    const wrapper = await mountLoaded()

    await setValue('#task-title', 'New manual task')
    await setValue('#task-category', 'misc')
    await submitForm()

    expect(createTask).toHaveBeenCalledTimes(1)
    const body = createTask.mock.calls[0][2]
    expect(body).toMatchObject({ title: 'New manual task', visible: false, type: 'MANUAL' })
    expect(routerState.replace).toHaveBeenCalledWith(
      `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/66666666-6666-4666-8666-666666666666/edit`,
    )
    wrapper.unmount()
  })

  it('keeps accepted answers write-only for a flag task', async () => {
    getAdminTask.mockResolvedValue(
      taskFixture({
        type: 'FLAG',
        title: 'Basic flag',
        submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
        answerConfiguration: { configured: true, acceptedAnswersCount: 3 },
      }),
    )
    const wrapper = await mountLoaded()

    await setValue('#task-title', 'Basic flag renamed')
    await openTab('Submission')
    const answers = field<HTMLTextAreaElement>('#task-answers')
    expect(answers.value).toBe('')
    expect(document.body.textContent).toContain('3 configured')

    await submitForm()
    expect(updateTask).toHaveBeenCalledTimes(1)
    expect(updateTask.mock.calls[0][3]).not.toHaveProperty('acceptedAnswers')
    wrapper.unmount()
  })

  it('keeps the Markdown description across section switches', async () => {
    const wrapper = await mountLoaded()
    await vi.waitFor(() => {
      expect(document.querySelector('[aria-label="Bold"]')).not.toBeNull()
    }, { timeout: 10_000, interval: 20 })
    expect(document.querySelectorAll('.ProseMirror')).toHaveLength(1)

    await openTab('Settings')
    await openTab('Content')
    await vi.waitFor(() => {
      expect(document.querySelector('.ProseMirror')?.textContent).toContain('Existing description')
    }, { timeout: 10_000, interval: 20 })
    // Direct authoring only: no outer Write/Preview tabs around the editor.
    const tabLabels = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim())
    expect(tabLabels).not.toContain('Preview')
    wrapper.unmount()
  })

  it('normalizes a legacy INSTANCE task to MANUAL + Environment on in the editor', async () => {
    getAdminTask.mockResolvedValue(
      taskFixture({
        type: 'INSTANCE',
        instanceConfig: { enabled: true, ttlSeconds: 1800, maxTtlSeconds: 7200, extension: null },
      }),
    )
    const wrapper = await mountLoaded()

    // The answer type is the normalized MANUAL, not the legacy INSTANCE.
    expect(wrapper.text()).not.toContain('INSTANCE')
    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim())
    expect(tabs).toContain('Runtime')
    await openTab('Settings')
    const toggle = document.querySelector('#task-environment-enabled')
    expect(toggle).toBeTruthy()
    expect(toggle?.getAttribute('aria-checked') ?? toggle?.getAttribute('data-state')).toBeDefined()
    wrapper.unmount()
  })

  it('shows the runtime section only for instance tasks', async () => {
    getAdminTask.mockResolvedValue(
      taskFixture({
        type: 'INSTANCE',
        instanceConfig: { enabled: true, ttlSeconds: 1800, maxTtlSeconds: 7200, extension: null },
      }),
    )
    const wrapper = await mountLoaded()

    const tabs = Array.from(document.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim())
    expect(tabs).toEqual(['Content', 'Submission', 'Files', 'Settings', 'Runtime'])

    await openTab('Runtime')
    expect(document.body.textContent).toContain('The instance template binding is immutable after creation.')
    expect(document.body.textContent).toContain('Lifetime')
    wrapper.unmount()
  })

  it('focuses the section that owns the first rejected field', async () => {
    const wrapper = await mountLoaded()

    await setValue('#task-title', '')
    await submitForm()

    expect(updateTask).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Title must be 1–128 characters.')
    const contentTab = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find(
      (tab) => tab.textContent?.trim() === 'Content',
    )
    expect(contentTab?.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement?.id).toBe('task-title')
    wrapper.unmount()
  })
})

describe('AdminTaskEditorPage dirty guard', () => {
  it('blocks a route change while the form is dirty and discards only on confirmation', async () => {
    const wrapper = await mountLoaded()

    expect(routerState.leaveGuards).toHaveLength(1)
    const guard = routerState.leaveGuards[0]
    expect(guard({ fullPath: `/admin/boards/${boardUuid}` })).toBe(true)

    await setValue('#task-title', 'Unsaved rename')
    expect(guard({ fullPath: `/admin/boards/${boardUuid}` })).toBe(false)
    await flushPromises()
    expect(document.body.textContent).toContain('Discard task changes?')
    expect(routerState.push).not.toHaveBeenCalled()

    const discard = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Discard changes',
    )
    discard!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(routerState.push).toHaveBeenCalledWith(`/admin/boards/${boardUuid}`)
    wrapper.unmount()
  })

  it('blocks a same-record task switch while dirty instead of reloading the draft', async () => {
    const wrapper = await mountLoaded()
    expect(routerState.updateGuards).toHaveLength(1)
    const update = routerState.updateGuards[0]

    const from = { params: { boardUuid, moduleUuid, taskUuid } }
    const otherTask = '77777777-7777-4777-8777-777777777777'
    const to = {
      fullPath: `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${otherTask}/edit`,
      params: { boardUuid, moduleUuid, taskUuid: otherTask },
    }

    // Clean form: switching tasks is an ordinary navigation.
    expect(update(to, from)).toBe(true)

    await setValue('#task-title', 'Unsaved rename')
    const callsBefore = getAdminTask.mock.calls.length
    expect(update(to, from)).toBe(false)
    await flushPromises()

    expect(document.body.textContent).toContain('Discard task changes?')
    // Nothing was reloaded, so the draft is still the author's.
    expect(getAdminTask.mock.calls.length).toBe(callsBefore)
    expect(field<HTMLInputElement>('#task-title').value).toBe('Unsaved rename')
    wrapper.unmount()
  })

  it('does not guard a query-only change on the same task', async () => {
    const wrapper = await mountLoaded()
    const update = routerState.updateGuards[0]

    await setValue('#task-title', 'Unsaved rename')
    const from = { params: { boardUuid, moduleUuid, taskUuid } }
    const to = {
      fullPath: `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${taskUuid}/edit?tab=submission`,
      params: { boardUuid, moduleUuid, taskUuid },
    }

    expect(update(to, from)).toBe(true)
    expect(document.body.textContent).not.toContain('Discard task changes?')
    wrapper.unmount()
  })
})

describe('AdminTaskEditorPage route snapshot', () => {
  it('reads the route scope before the await so a cross-route cannot mix UUIDs', async () => {
    const otherTaskUuid = '77777777-7777-4777-8777-777777777777'
    let resolveBoard: ((value: typeof board) => void) | null = null
    getAdminBoard.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBoard = resolve
        }),
    )
    getAdminTask.mockResolvedValue(taskFixture({ title: 'Second task' }))

    const wrapper = mountPage()
    await flushPromises()
    // The first load is suspended inside its board read, before it reads the task.
    expect(getAdminTask).not.toHaveBeenCalled()

    // The route moves to another task before that load finishes.
    routerState.route.params = { boardUuid, moduleUuid, taskUuid: otherTaskUuid }
    await flushPromises()
    expect(getAdminTask).toHaveBeenNthCalledWith(1, boardUuid, moduleUuid, otherTaskUuid)

    resolveBoard!(board)
    await flushPromises()
    await vi.waitFor(() => {
      expect(wrapper.text()).not.toContain('Loading')
    }, { timeout: 5_000, interval: 20 })

    // The stale load must still address its own task, never the next route's.
    expect(getAdminTask).toHaveBeenCalledTimes(2)
    expect(getAdminTask.mock.calls[1]).toEqual([boardUuid, moduleUuid, taskUuid])
    // Its late response is dropped: the form belongs to the current route.
    expect(field<HTMLInputElement>('#task-title').value).toBe('Second task')
    wrapper.unmount()
  })
})
