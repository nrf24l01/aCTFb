import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { flushPromises, mount } from '@vue/test-utils'
import { useRoute } from 'vue-router'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TaskPage from '@/features/boards/pages/TaskPage.vue'
import { Dialog } from '@/components/ui/dialog'
import { boardsApi } from '@/features/boards/api/boards'
import { ApiError } from '@/shared/api/errors'
import type { Board, BoardPermissionsResponse, Module, Task } from '@/shared/types/api'

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  const route = reactive({ params: { boardUuid: 'board-1', moduleUuid: 'module-1', taskUuid: 'task-1' }, query: {}, fullPath: '/x' })
  // The standalone reader registers its own dirty-draft navigation guards; the
  // unit suite records them instead of running a real router. The guard also
  // subscribes to history/afterEach for traversal deltas, so the fake router
  // exposes those seams. Real Back/Forward replay is covered separately in
  // TaskPage.navigation.test.ts against a real memory router.
  const guards: Array<(to: { fullPath: string }) => unknown> = []
  const fakeRouter = {
    push: vi.fn(() => Promise.resolve()),
    replace: vi.fn(() => Promise.resolve()),
    afterEach: vi.fn(() => () => {}),
    options: { history: { listen: vi.fn(() => () => {}), go: vi.fn(), state: {} } },
  }
  return {
    useRoute: () => route,
    useRouter: () => fakeRouter,
    onBeforeRouteUpdate: (fn: (to: { fullPath: string }) => unknown) => guards.push(fn),
    onBeforeRouteLeave: (fn: (to: { fullPath: string }) => unknown) => guards.push(fn),
    __guards: guards,
  }
})

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getBoard: vi.fn(),
    getModule: vi.fn(),
    getTask: vi.fn(),
    getMyPermissions: vi.fn(),
    listMySubmissions: vi.fn(),
  },
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: { status: 'authenticated', user: { roles: ['admin'] } } }),
}))

const getBoard = vi.mocked(boardsApi.getBoard)
const getModule = vi.mocked(boardsApi.getModule)
const getTask = vi.mocked(boardsApi.getTask)
const getMyPermissions = vi.mocked(boardsApi.getMyPermissions)
const listMySubmissions = vi.mocked(boardsApi.listMySubmissions)

const board: Board = {
  uuid: 'board-1',
  slug: 'staff-board',
  name: 'Staff board',
  moduleTypes: ['TASKS'],
  modulesCount: 1,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  status: 'ACTIVE',
  rating: { visibility: 'PUBLIC' },
  joined: false,
  description: 'Private board',
  visibility: 'PRIVATE',
  preview: true,
  canParticipate: false,
}

const moduleItem: Module = {
  uuid: 'module-1',
  boardUuid: 'board-1',
  name: 'Flag module',
  type: 'TASKS',
  allowedTaskTypes: ['FLAG'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 0,
  description: 'Flag tasks',
  preview: true,
  canParticipate: false,
}

const task: Task = {
  uuid: 'task-1',
  moduleUuid: 'module-1',
  type: 'FLAG',
  title: 'Preview flag',
  category: 'web',
  points: 100,
  status: 'AVAILABLE',
  solved: false,
  instanceRequired: false,
  description: 'Preview description',
  attachments: [],
  submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
  instance: { required: false, status: 'NOT_CREATED', canStart: false },
  preview: true,
  canParticipate: false,
}

const permissions: BoardPermissionsResponse = {
  boardUuid: 'board-1',
  roles: ['board_owner'],
  permissions: ['board.read', 'module.tasks.manage'],
  modules: [],
}

async function mountPage() {
  const wrapper = mount(TaskPage, {
    global: {
      stubs: {
        RouterLink: { props: ['to'], template: '<a><slot /></a>' },
        SubmissionDock: { name: 'SubmissionDock', template: '<section data-slot="submission-dock"><form data-test="flag-form" /></section>' },
        ManualSubmissionForm: { template: '<form data-test="manual-form" />' },
        InstancePanel: { template: '<div data-test="instance-panel" />' },
      },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  useRoute().params.taskUuid = 'task-1'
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

describe('TaskPage staff preview', () => {
  it('gives a manual answer the main writing surface rather than a narrow settings rail', async () => {
    getTask.mockResolvedValue({
      ...task, type: 'MANUAL', preview: false, canParticipate: true,
      submission: { mode: 'TEXT', checker: 'MANUAL' },
    })
    const wrapper = await mountPage()
    expect(wrapper.get('[data-slot="workspace-main"]').find('[data-test="manual-form"]').exists()).toBe(true)
    expect(wrapper.find('[data-slot="workspace-aside"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('clears the previous private task immediately on a task URL change', async () => {
    const wrapper = await mountPage()
    getTask.mockImplementationOnce(() => new Promise(() => {}))
    useRoute().params.taskUuid = 'task-2'
    await flushPromises()
    expect(wrapper.text()).not.toContain('Preview description')
    expect(getTask).toHaveBeenLastCalledWith('board-1', 'module-1', 'task-2')
    wrapper.unmount()
  })

  it('clears participation content if reauthorization fails after a submission', async () => {
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    const wrapper = await mountPage()
    getTask.mockRejectedValueOnce(new ApiError(403, {
      code: 'MODULE_NOT_AVAILABLE', message: 'Module not available',
      traceId: '', timestamp: '', path: '',
    }))
    wrapper.findComponent({ name: 'SubmissionDock' }).vm.$emit('submitted', { status: 'ACCEPTED' })
    await flushPromises()
    expect(wrapper.text()).toContain('Could not load task')
    expect(wrapper.find('[data-test="flag-form"]').exists()).toBe(false)
    wrapper.unmount()
  })
  it('reads the task as staff preview without calling own history or showing fake attempts', async () => {
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Preview flag')
    expect(wrapper.text()).toContain('Organizer preview')
    expect(wrapper.text()).not.toContain('Could not load submission history')
    expect(wrapper.text()).not.toContain('No submissions yet')
    expect(listMySubmissions).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="flag-form"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="instance-panel"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('treats a joined-but-preview task as preview: no history, no submit, no instance', async () => {
    // The participant row survived a revoked access group: joined is true, but
    // the backend marks the read as a preview.
    getBoard.mockResolvedValue({ ...board, joined: true })
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Organizer preview — participant access is unavailable')
    expect(listMySubmissions).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="flag-form"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="instance-panel"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Could not load submission history')
    wrapper.unmount()
  })

  it('keeps the participant submission form and history for an eligible participant', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    const wrapper = await mountPage()

    expect(listMySubmissions).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="flag-form"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Organizer preview')
    wrapper.unmount()
  })
})

describe('TaskPage V4 challenge dialog regions', () => {
  async function mountDialog() {
    const Host = defineComponent({
      components: { Dialog, TaskPage },
      setup: () => ({ taskUuid: 'task-1' }),
      template: '<Dialog :open="true"><TaskPage variant="dialog" :task-uuid="taskUuid" /></Dialog>',
    })
    const wrapper = mount(Host, {
      global: {
        stubs: {
          RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
          SubmissionDock: { name: 'SubmissionDock', template: '<section data-slot="submission-dock"><form data-test="flag-form" /></section>' },
          ManualSubmissionForm: { template: '<form data-test="manual-form" />' },
          InstancePanel: { template: '<div data-test="instance-panel" />' },
        },
      },
    })
    await flushPromises()
    return wrapper
  }

  const participantTask: Task = {
    ...task,
    preview: false,
    canParticipate: true,
  }

  it('renders header, content and dock regions with the spec hierarchy', async () => {
    getTask.mockResolvedValue(participantTask)
    getMyPermissions.mockResolvedValue(permissions)
    const wrapper = await mountDialog()

    const header = wrapper.get('[data-slot="challenge-header"]')
    expect(header.text()).toContain('Preview flag')
    expect(header.text()).toContain('100 points')
    // Redundant status and type badges are gone: the header shows the category
    // once plus points, not an Available/FLAG badge wall.
    expect(header.find('[data-slot="status-pill"]').exists()).toBe(false)
    expect(header.findAll('[data-slot="badge"]')).toHaveLength(0)
    expect(wrapper.get('[data-slot="challenge-content"]').text()).toContain('Preview description')
    expect(wrapper.find('[data-slot="submission-dock"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows authorized First Blood information when available', async () => {
    getTask.mockResolvedValue({
      ...participantTask,
      firstBloodOwn: true,
      firstBloodSubjectName: 'rvw_test',
      firstBloodAwardedAt: '2026-01-01T00:00:00Z',
    })
    getMyPermissions.mockResolvedValue(permissions)
    const wrapper = await mountDialog()
    const info = wrapper.get('[data-slot="challenge-first-blood"]')
    expect(info.text()).toContain('Your first blood')
    expect(info.find('svg').exists()).toBe(true)
    wrapper.unmount()

    getTask.mockResolvedValue({
      ...participantTask,
      firstBloodOwn: false,
      firstBloodSubjectName: 'someone_else',
      firstBloodAwardedAt: '2026-01-01T00:00:00Z',
    })
    const other = await mountDialog()
    const otherInfo = other.get('[data-slot="challenge-first-blood"]')
    expect(otherInfo.text()).toContain('First blood by someone_else')
    expect(otherInfo.text()).not.toContain('Your first blood')
    other.unmount()

    getTask.mockResolvedValue(participantTask)
    const none = await mountDialog()
    expect(none.find('[data-slot="challenge-first-blood"]').exists()).toBe(false)
    none.unmount()
  })

  it('renders the three regions for a FLAG task as one docked composer surface', async () => {
    getTask.mockResolvedValue(participantTask)
    getMyPermissions.mockResolvedValue(permissions)
    const wrapper = await mountDialog()
    const dock = wrapper.get('[data-slot="submission-dock"]')
    // The dock is a distinct region holding the composer; the surface styling
    // itself is contracted in SubmissionDock's own suite.
    expect(dock.find('form[data-test="flag-form"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps the standalone link in the header and the close control in the chrome', async () => {
    getTask.mockResolvedValue(participantTask)
    getMyPermissions.mockResolvedValue(permissions)
    const wrapper = await mountDialog()
    const link = wrapper.get('[data-slot="challenge-header"] a[href="/boards/board-1/modules/module-1/tasks/task-1"]')
    expect(link.attributes('target')).toBe('_blank')
    wrapper.unmount()
  })

  it('uses a neutral dark scrim without backdrop blur', () => {
    const overlay = readFileSync(resolve(process.cwd(), 'src/components/ui/dialog/DialogOverlay.vue'), 'utf8')
    expect(overlay).toContain('bg-black/60')
    expect(overlay).not.toContain('backdrop-blur')
    const sheet = readFileSync(resolve(process.cwd(), 'src/components/ui/sheet/SheetOverlay.vue'), 'utf8')
    expect(sheet).not.toContain('backdrop-blur')
  })
})

describe('TaskPage V4 standalone FLAG layout', () => {
  it('uses one centered reading column for ordinary FLAG tasks', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    const wrapper = await mountPage()

    const column = wrapper.get('[data-slot="standalone-column"]')
    // Nav, header, content, dock order; no two-column workspace.
    expect(wrapper.find('[data-slot="workspace"]').exists()).toBe(false)
    expect(wrapper.find('[data-slot="workspace-aside"]').exists()).toBe(false)
    expect(column.find('[data-slot="challenge-content"]').exists()).toBe(true)
    expect(column.find('[data-slot="submission-dock"]').exists()).toBe(true)
    // The dock follows the content, never beside it.
    expect(
      column.element.compareDocumentPosition(column.get('[data-slot="submission-dock"]').element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    wrapper.unmount()
  })

  it('constrains the reading surface to the 760–1000px band and aligns the back context', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/features/boards/pages/TaskPage.vue'), 'utf8')
    expect(source).toMatch(/\.standalone-column \{[^}]*max-width: 55rem;/)
    expect(source).toMatch(/\.standalone-column \{[^}]*margin-inline: auto;/)
    // RF10: nav, header, content and dock share the same centered column.
    expect(source).toMatch(/:class="isFlagTask \? 'standalone-column' : ''"/)
  })

  it('reads MANUAL and legacy INSTANCE with a runtime in one column: condition -> instance panel -> report form', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({
      ...task,
      type: 'INSTANCE',
      preview: false,
      canParticipate: true,
      instanceRequired: true,
      // The instance-backed manual contract: INSTANCE carries MANUAL review.
      submission: { mode: 'TEXT', checker: 'MANUAL', text: { required: true, minLength: 1, maxLength: 4000 }, files: null },
      instance: { required: true, status: 'NOT_CREATED', canStart: true },
    })
    const wrapper = await mountPage()

    const workspace = wrapper.get('[data-slot="workspace"]')
    // §1 target table: no two-column workspace; the panel precedes the form.
    expect(wrapper.find('[data-slot="workspace-aside"]').exists()).toBe(false)
    const panel = workspace.get('[data-test="instance-panel"]').element
    const form = workspace.get('[data-test="manual-form"]').element
    expect(panel.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    wrapper.unmount()
  })
})

describe('TaskPage description rendering', () => {
  it('renders the description through the Markdown token styles', async () => {
    getTask.mockResolvedValue({
      ...task,
      description: '**bold** and\n\n```python\ndef f():\n  return 1\n```',
    })
    const wrapper = await mountPage()

    const article = wrapper.get('section[aria-label="Task description"] article')
    expect(article.classes()).toContain('markdown-body')
    expect(article.find('strong').exists()).toBe(true)
    expect(article.find('.hljs-keyword').exists()).toBe(true)
    expect(article.text()).not.toContain('**bold**')
    expect(article.text()).not.toContain('```')
    wrapper.unmount()
  })

  it('keeps the description region semantic without a visible Description header', async () => {
    const wrapper = await mountPage()

    const region = wrapper.get('section[aria-label="Task description"]')
    expect(region.find('article').exists()).toBe(true)
    expect(region.find('h2').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Description')
    wrapper.unmount()
  })

  it('escapes raw HTML in the description instead of rendering it', async () => {
    getTask.mockResolvedValue({ ...task, description: '<script>alert(1)</script>' })
    const wrapper = await mountPage()

    const article = wrapper.get('section[aria-label="Task description"] article')
    expect(article.find('script').exists()).toBe(false)
    expect(article.text()).toContain('<script>alert(1)</script>')
    wrapper.unmount()
  })
})

describe('TaskPage desktop workspace regions', () => {
  it('keeps the FLAG dock in the reading column with no duplicate history', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    const wrapper = await mountPage()

    const column = wrapper.get('[data-slot="standalone-column"]')
    expect(column.find('[data-slot="challenge-content"]').exists()).toBe(true)
    expect(column.find('[data-test="flag-form"]').exists()).toBe(true)
    // The FLAG dock owns the compact history; the generic table is gone.
    expect(wrapper.find('#history-heading').exists()).toBe(false)
    expect(
      column.element.compareDocumentPosition(column.get('[data-slot="submission-dock"]').element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    wrapper.unmount()
  })

  it('keeps the preview explanation without participant controls or history', async () => {
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Organizer preview')
    expect(wrapper.find('[data-test="flag-form"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="instance-panel"]').exists()).toBe(false)
    expect(wrapper.find('#history-heading').exists()).toBe(false)
    expect(listMySubmissions).not.toHaveBeenCalled()

    wrapper.unmount()
  })
})

describe('TaskPage student outcome presentation', () => {
  it('renders the solved state through the dock, not a badge wall', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({
      ...task,
      preview: false,
      canParticipate: true,
      status: 'SOLVED',
      solved: true,
    })
    const wrapper = await mountPage()

    // V4: the header carries no badges at all; the dock states the verdict.
    expect(wrapper.findAll('[data-slot="badge"]')).toHaveLength(0)
    expect(wrapper.find('[data-slot="submission-dock"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the history heading once and labels the table for assistive technology', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, type: 'MANUAL', preview: false, canParticipate: true })
    listMySubmissions.mockResolvedValue({
      items: [
        {
          uuid: 'submission-1',
          status: 'ACCEPTED',
          text: null,
          files: [],
          scoreAwarded: 100,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      limit: 100,
      offset: 0,
      total: 1,
    })
    const wrapper = await mountPage()

    expect(wrapper.findAll('#history-heading')).toHaveLength(1)
    expect(wrapper.get('#history-heading').text()).toBe('Your submissions')
    expect(wrapper.get('table caption').text()).toBe('Your submissions')
    expect(wrapper.text()).not.toContain('Your submission history')
    wrapper.unmount()
  })
})

describe('TaskPage standalone and overlay variants', () => {
  function mountOverlay(taskUuid = 'task-1', stubs: Record<string, unknown> = {}) {
    const Host = defineComponent({
      components: { Dialog, TaskPage },
      setup: () => ({ taskUuid }),
      template: '<Dialog :open="true"><TaskPage variant="dialog" :task-uuid="taskUuid" /></Dialog>',
    })
    return mount(Host, {
      global: {
        stubs: {
          RouterLink: { props: ['to'], template: '<a><slot /></a>' },
          SubmissionDock: { name: 'SubmissionDock', template: '<section data-slot="submission-dock"><form data-test="flag-form" /></section>' },
          InstancePanel: { template: '<div data-test="instance-panel" />' },
          ...stubs,
        },
      },
    })
  }

  it('renders the same reader from an explicit taskUuid prop instead of a route param', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    delete (useRoute().params as Record<string, unknown>).taskUuid

    const wrapper = mountOverlay('task-1')
    await flushPromises()

    expect(getTask).toHaveBeenCalledWith('board-1', 'module-1', 'task-1')
    const reader = wrapper.get('[data-slot="task-reader"]')
    expect(reader.attributes('data-variant')).toBe('dialog')
    expect(wrapper.find('[data-slot="dialog-title"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Preview flag')
    expect(wrapper.text()).toContain('Preview description')
    // One composer implementation: the overlay reuses the real flag form.
    expect(wrapper.find('[data-test="flag-form"]').exists()).toBe(true)
    // The overlay is not a page: no breadcrumb and no H1 competing with the dialog title.
    expect(wrapper.find('nav[aria-label="Task navigation"]').exists()).toBe(false)
    expect(wrapper.find('h1').exists()).toBe(false)
    wrapper.unmount()
  })

  it('offers a real canonical Open in new tab anchor that leaves the overlay untouched', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    delete (useRoute().params as Record<string, unknown>).taskUuid

    const wrapper = mountOverlay('task-1')
    await flushPromises()

    const link = wrapper.get('a[target="_blank"]')
    expect(link.attributes('href')).toBe('/boards/board-1/modules/module-1/tasks/task-1')
    expect(link.attributes('rel')).toBe('noopener')
    expect(link.attributes('aria-label')).toContain('in new tab')
    expect(wrapper.find('[data-slot="dialog-title"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps the standalone canonical page as a full page with breadcrumb and H1', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })

    const wrapper = await mountPage()

    expect(wrapper.get('[data-slot="task-reader"]').attributes('data-variant')).toBe('standalone')
    expect(wrapper.find('nav[aria-label="Task navigation"]').exists()).toBe(true)
    expect(wrapper.get('h1').text()).toBe('Preview flag')
    expect(wrapper.find('a[target="_blank"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Expand task')
    expect(wrapper.text()).not.toContain('Close task')
    wrapper.unmount()
  })

  it('keeps an accessible dialog title while the overlay read is still pending', async () => {
    getTask.mockImplementationOnce(() => new Promise(() => {}))
    delete (useRoute().params as Record<string, unknown>).taskUuid

    const wrapper = mountOverlay('task-1')
    await flushPromises()

    expect(wrapper.get('[data-slot="dialog-title"]').text()).toBe('Task')
    wrapper.unmount()
  })

  it('keeps the dialog title and a retry path when the overlay read is denied', async () => {
    getTask.mockRejectedValueOnce(new Error('revoked'))
    delete (useRoute().params as Record<string, unknown>).taskUuid

    const wrapper = mountOverlay('task-1')
    await flushPromises()

    expect(wrapper.get('[data-slot="dialog-title"]').text()).toBe('Task')
    expect(wrapper.text()).toContain('Could not load task')
    expect(wrapper.findAll('button').some((button) => button.text() === 'Retry')).toBe(true)
    wrapper.unmount()
  })

  it('reports unsaved manual work so only the overlay can guard a dismissal', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({
      ...task,
      type: 'MANUAL',
      preview: false,
      canParticipate: true,
      submission: { mode: 'TEXT', checker: 'MANUAL', text: { required: true, minLength: 1, maxLength: 4000 }, files: null },
    })
    delete (useRoute().params as Record<string, unknown>).taskUuid

    const wrapper = mountOverlay('task-1')
    await flushPromises()

    const reader = wrapper.findComponent(TaskPage)
    expect((reader.vm as unknown as { isDirty: () => boolean }).isDirty()).toBe(false)

    await wrapper.get('#manual-submission-text').setValue('draft report text')
    expect((reader.vm as unknown as { isDirty: () => boolean }).isDirty()).toBe(true)
    wrapper.unmount()
  })

  it('never reports a typed flag as unsaved work', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    delete (useRoute().params as Record<string, unknown>).taskUuid

    const wrapper = mountOverlay('task-1', {
      SubmissionDock: {
        name: 'SubmissionDock',
        template: '<form data-test="flag-form"><input aria-label="flag" /></form>',
      },
    })
    await flushPromises()

    const reader = wrapper.findComponent(TaskPage)
    expect((reader.vm as unknown as { isDirty: () => boolean }).isDirty()).toBe(false)
    wrapper.unmount()
  })
})
