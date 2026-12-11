import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TaskPage from '@/features/boards/pages/TaskPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { ApiError, NetworkError } from '@/shared/api/errors'
import type { Board, BoardPermissionsResponse, Module, Task } from '@/shared/types/api'

/**
 * The canonical standalone page owns its own navigation, so a dirty manual
 * answer must survive Back and link clicks exactly like the overlay does. These
 * tests use a real memory router (not a guard mock) to prove that an aborted
 * popstate is restored by Vue Router and the draft is not lost.
 */
vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getBoard: vi.fn(),
    getModule: vi.fn(),
    getTask: vi.fn(),
    getMyPermissions: vi.fn(),
    listMySubmissions: vi.fn(),
  },
}))

const session = vi.hoisted(() => ({ current: null as null | { status: string; user: { roles: string[]; uuid: string } | null } }))
vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: session.current }),
}))

const getBoard = vi.mocked(boardsApi.getBoard)
const getModule = vi.mocked(boardsApi.getModule)
const getTask = vi.mocked(boardsApi.getTask)
const getMyPermissions = vi.mocked(boardsApi.getMyPermissions)
const listMySubmissions = vi.mocked(boardsApi.listMySubmissions)

const board: Board = {
  uuid: 'board-1',
  slug: 'board',
  name: 'Board',
  moduleTypes: ['TASKS'],
  modulesCount: 1,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  status: 'ACTIVE',
  rating: { visibility: 'PUBLIC' },
  joined: true,
  description: '',
  visibility: 'PRIVATE',
  preview: false,
  canParticipate: true,
}

const moduleItem: Module = {
  uuid: 'module-1',
  boardUuid: 'board-1',
  name: 'Forensics',
  type: 'TASKS',
  allowedTaskTypes: ['MANUAL'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 0,
  description: '',
  preview: false,
  canParticipate: true,
  taskProgress: { solvedTasks: 0, totalTasks: 1 },
}

const task: Task = {
  uuid: 'task-1',
  moduleUuid: 'module-1',
  type: 'MANUAL',
  title: 'Report',
  category: 'forensics',
  points: 50,
  status: 'AVAILABLE',
  solved: false,
  instanceRequired: false,
  description: 'Write a report.',
  attachments: [],
  submission: {
    mode: 'TEXT',
    checker: 'MANUAL',
    text: { required: true, minLength: 1, maxLength: 4000 },
    files: null,
  },
  instance: { required: false, status: 'NOT_CREATED', canStart: false },
  preview: false,
  canParticipate: true,
}

const permissions: BoardPermissionsResponse = {
  boardUuid: 'board-1',
  roles: [],
  permissions: [],
  modules: [],
}

const TASK_PATH = '/boards/board-1/modules/module-1/tasks/task-1'
const MODULE_PATH = '/boards/board-1/modules/module-1'
const BOARDS_PATH = '/boards'

function buildRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/boards/:boardUuid/modules/:moduleUuid',
        name: 'module',
        component: { template: '<div data-test="module">Module grid</div>' },
      },
      {
        path: '/boards/:boardUuid/modules/:moduleUuid/tasks/:taskUuid',
        name: 'task',
        component: TaskPage,
      },
      { path: '/boards', name: 'boards', component: { template: '<div data-test="boards">Boards</div>' } },
      { path: '/sign-in', name: 'sign-in', component: { template: '<div>Sign in</div>' } },
    ],
  })
}

/** Real traversal stack: [boards, module, task]. */
async function mountStandalone() {
  const router = buildRouter()
  await router.push(BOARDS_PATH)
  await router.push(MODULE_PATH)
  await router.push(TASK_PATH)
  await flushPromises()
  const wrapper = mount({ template: '<RouterView />' }, {
    attachTo: document.body,
    global: { plugins: [router] },
  })
  await flushPromises()
  return { router, wrapper }
}

function buttonByText(text: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll('button')]
    .find((item) => item.textContent?.trim() === text)
}

function confirmOpen(): boolean {
  return document.body.textContent?.includes('Discard your unsaved answer?') === true
}

beforeEach(() => {
  session.current = reactive({ status: 'authenticated', user: { roles: [], uuid: 'account-1' } })
  getBoard.mockReset()
  getModule.mockReset()
  getTask.mockReset()
  getMyPermissions.mockReset()
  listMySubmissions.mockReset()
  getBoard.mockResolvedValue(board)
  getModule.mockResolvedValue(moduleItem)
  getTask.mockResolvedValue(task)
  getMyPermissions.mockResolvedValue(permissions)
  listMySubmissions.mockResolvedValue({ items: [], limit: 100, offset: 0, total: 0 })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('standalone task dirty-draft guard', () => {
  it('removes private task and unsaved response when the principal logs out', async () => {
    const { wrapper } = await mountStandalone()
    await wrapper.get('#manual-submission-text').setValue('Private local report')
    session.current!.status = 'anonymous'
    await flushPromises()
    expect(wrapper.text()).not.toContain('Write a report.')
    expect(wrapper.find('#manual-submission-text').exists()).toBe(false)
    wrapper.unmount()
  })

  it('revalidates the open task on focus without discarding an unsaved report', async () => {
    const { wrapper } = await mountStandalone()
    await wrapper.get('#manual-submission-text').setValue('Unsaved analysis')
    getTask.mockResolvedValueOnce({ ...task, description: 'Updated authorized condition' })
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).toContain('Updated authorized condition')
    expect((wrapper.get('#manual-submission-text').element as HTMLTextAreaElement).value).toBe('Unsaved analysis')
    wrapper.unmount()
  })

  it('purges protected task content when focus revalidation reports revocation', async () => {
    const { wrapper } = await mountStandalone()
    await wrapper.get('#manual-submission-text').setValue('Sensitive local report')
    getTask.mockRejectedValueOnce(new ApiError(403, {
      code: 'MODULE_NOT_AVAILABLE', message: '', timestamp: '', path: '', traceId: '',
    }))
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).toContain('Could not load task')
    expect(wrapper.text()).not.toContain('Write a report.')
    expect(wrapper.find('#manual-submission-text').exists()).toBe(false)
    wrapper.unmount()
  })

  it('retains the authorized task and local draft on a transport refresh failure', async () => {
    const { wrapper } = await mountStandalone()
    await wrapper.get('#manual-submission-text').setValue('Still unsaved')
    getTask.mockRejectedValueOnce(new NetworkError())
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).toContain('Write a report.')
    expect((wrapper.get('#manual-submission-text').element as HTMLTextAreaElement).value).toBe('Still unsaved')
    wrapper.unmount()
  })

  function entry(router: ReturnType<typeof buildRouter>) {
    return router.options.history.location
  }

  it('aborts browser Back on a dirty manual answer and keeps the draft and index', async () => {
    const { router, wrapper } = await mountStandalone()
    const draft = 'x'.repeat(40)
    await wrapper.get('#manual-submission-text').setValue(draft)
    await flushPromises()
    const entryBefore = entry(router)

    router.back()
    await flushPromises()

    expect(confirmOpen()).toBe(true)
    expect(router.currentRoute.value.name).toBe('task')
    // Vue Router reverted the popstate: same entry, same draft.
    expect(entry(router)).toBe(entryBefore)
    expect((wrapper.get('#manual-submission-text').element as HTMLTextAreaElement).value).toBe(draft)

    buttonByText('Cancel')!.click()
    await flushPromises()

    expect(confirmOpen()).toBe(false)
    expect(router.currentRoute.value.name).toBe('task')
    expect(entry(router)).toBe(entryBefore)
    expect((wrapper.get('#manual-submission-text').element as HTMLTextAreaElement).value).toBe(draft)
    wrapper.unmount()
  })

  it('discards a Back by replaying the traversal, keeping Back and Forward alive', async () => {
    const { router, wrapper } = await mountStandalone()
    await wrapper.get('#manual-submission-text').setValue('unsaved report')
    await flushPromises()

    router.back()
    await flushPromises()
    buttonByText('Discard answer')!.click()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('module')

    // Forward reopens the task instead of leaving a dead end.
    router.forward()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('task')

    // Back still walks the real stack: task -> module -> boards.
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('module')

    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('boards')
    wrapper.unmount()
  })

  it('confirms before leaving to another route and replays the push after Discard', async () => {
    const { router, wrapper } = await mountStandalone()
    await wrapper.get('#manual-submission-text').setValue('unsaved report')
    await flushPromises()

    void router.push('/boards')
    await flushPromises()

    expect(confirmOpen()).toBe(true)
    expect(router.currentRoute.value.name).toBe('task')

    buttonByText('Cancel')!.click()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('task')

    void router.push('/boards')
    await flushPromises()
    buttonByText('Discard answer')!.click()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('boards')

    // The replayed push kept the previous entries instead of erasing them.
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('task')
    wrapper.unmount()
  })

  it('never prompts for a clean page or an empty manual form', async () => {
    const { router, wrapper } = await mountStandalone()

    router.back()
    await flushPromises()

    expect(confirmOpen()).toBe(false)
    expect(router.currentRoute.value.name).toBe('module')
    wrapper.unmount()
  })
})
