import { flushPromises, mount } from '@vue/test-utils'
import { useRoute } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TaskPage from '@/features/boards/pages/TaskPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import type { Board, BoardPermissionsResponse, Module, Task } from '@/shared/types/api'

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  const route = reactive({ params: { boardUuid: 'board-1', moduleUuid: 'module-1', taskUuid: 'task-1' }, fullPath: '/x' })
  return { useRoute: () => route }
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
        FlagSubmitForm: { name: 'FlagSubmitForm', template: '<form data-test="flag-form" />' },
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

  it('reports the authorized task type only after the task read succeeds', async () => {
    const wrapper = await mountPage()
    expect(wrapper.emitted('loaded')).toHaveLength(1)
    expect(wrapper.emitted('loaded')?.at(-1)).toEqual([task])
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
    getTask.mockRejectedValueOnce(new Error('access revoked'))
    wrapper.findComponent({ name: 'FlagSubmitForm' }).vm.$emit('submitted', { status: 'ACCEPTED' })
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

describe('TaskPage desktop workspace regions', () => {  it('keeps the description in the main column, participation in the rail and history below the workspace', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
    const wrapper = await mountPage()

    const workspace = wrapper.get('[data-slot="workspace"]')
    const main = workspace.get('[data-slot="workspace-main"]')
    const aside = workspace.get('[data-slot="workspace-aside"]')
    const history = wrapper.get('#history-heading')

    expect(main.find('section[aria-label="Task description"]').exists()).toBe(true)
    expect(aside.find('[data-test="flag-form"]').exists()).toBe(true)
    expect(workspace.find('#history-heading').exists()).toBe(false)
    expect(
      main.element.compareDocumentPosition(aside.element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      workspace.element.compareDocumentPosition(history.element) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    wrapper.unmount()
  })

  it('keeps the preview explanation in the rail without participant controls or history', async () => {
    const wrapper = await mountPage()

    const aside = wrapper.get('[data-slot="workspace-aside"]')
    expect(aside.text()).toContain('Submission and instance actions are available after joining the board.')
    expect(aside.find('[data-test="flag-form"]').exists()).toBe(false)
    expect(aside.find('[data-test="instance-panel"]').exists()).toBe(false)
    expect(wrapper.find('#history-heading').exists()).toBe(false)
    expect(listMySubmissions).not.toHaveBeenCalled()

    wrapper.unmount()
  })
})

describe('TaskPage student outcome presentation', () => {
  it('does not render a second grey Solved badge beside the status pill', async () => {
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

    const solvedBadges = wrapper
      .findAll('[data-slot="badge"]')
      .filter((badge) => badge.text().trim() === 'Solved')
    expect(solvedBadges).toHaveLength(1)
    wrapper.unmount()
  })

  it('renders the history heading once and labels the table for assistive technology', async () => {
    getBoard.mockResolvedValue({ ...board, joined: true, preview: false, canParticipate: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: true })
    getTask.mockResolvedValue({ ...task, preview: false, canParticipate: true })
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
