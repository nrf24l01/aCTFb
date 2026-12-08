import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ModulePage from '@/features/boards/pages/ModulePage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { ApiError, NetworkError } from '@/shared/api/errors'
import type { Board, Module, TaskListItem, TaskListResponse } from '@/shared/types/api'

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  const route = reactive({
    params: { boardUuid: 'board-1', moduleUuid: 'module-1' },
  })
  return { useRoute: () => route }
})

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getBoard: vi.fn(),
    getModule: vi.fn(),
    listTasks: vi.fn(),
  },
}))

const route = useRoute() as unknown as {
  params: { boardUuid: string; moduleUuid: string; taskUuid?: string }
}
const getBoard = vi.mocked(boardsApi.getBoard)
const getModule = vi.mocked(boardsApi.getModule)
const listTasks = vi.mocked(boardsApi.listTasks)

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

const participantBoard: Board = {
  ...board,
  name: 'Participant board',
  joined: true,
  preview: false,
  canParticipate: true,
}

const participantModule: Module = {
  ...moduleItem,
  preview: false,
  canParticipate: true,
  taskProgress: { solvedTasks: 3, totalTasks: 8 },
}

const task: TaskListItem = {
  uuid: 'task-1',
  moduleUuid: 'module-1',
  type: 'FLAG',
  title: 'Preview flag',
  category: 'web',
  points: 100,
  status: 'AVAILABLE',
  solved: false,
  instanceRequired: false,
  preview: true,
  canParticipate: false,
}

function page(items: TaskListItem[], total = items.length, offset = 0): TaskListResponse {
  return { items, limit: 100, offset, total }
}

function forbidden(): ApiError {
  return new ApiError(403, {
    code: 'BOARD_ACCESS_DENIED',
    message: 'Board access denied',
    path: '/api/v2/boards/board-1/modules/module-1/tasks',
    timestamp: '2026-11-25T09:00:00Z',
    traceId: 'trace-board',
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function mountPage() {
  const wrapper = mount(ModulePage, {
    global: { stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' } } },
  })
  await flushPromises()
  return wrapper
}

function filterButton(wrapper: Awaited<ReturnType<typeof mountPage>>, name: string) {
  return wrapper.findAll('button').find((button) => button.text() === name)
}

function filterButtons(wrapper: Awaited<ReturnType<typeof mountPage>>) {
  return ['All', 'Unsolved', 'Solved']
    .map((name) => filterButton(wrapper, name))
    .filter((button) => button !== undefined)
}

beforeEach(() => {
  route.params.boardUuid = 'board-1'
  route.params.moduleUuid = 'module-1'
  delete route.params.taskUuid
  getBoard.mockReset()
  getModule.mockReset()
  listTasks.mockReset()
  getBoard.mockResolvedValue(board)
  getModule.mockResolvedValue(moduleItem)
})

describe('ModulePage staff preview', () => {
  it('renders the back link with an SVG chevron instead of a text glyph', async () => {
    listTasks.mockResolvedValue(page([task]))
    const wrapper = await mountPage()

    const backLink = wrapper.findAll('a').find((link) => link.text().includes('Staff board'))
    expect(backLink).toBeDefined()
    expect(backLink!.find('svg').exists()).toBe(true)
    expect(backLink!.text()).toContain('Staff board')
    expect(wrapper.text()).not.toContain('‹')
    wrapper.unmount()
  })

  it('renders the real staff task list with an organizer preview banner when not joined', async () => {
    listTasks.mockResolvedValue(page([task]))
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Organizer preview')
    expect(wrapper.text()).toContain('Preview flag')
    expect(wrapper.text()).not.toContain('Could not load module')
    expect(filterButtons(wrapper)).toHaveLength(0)
    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a preview state, not a fatal error, when a joined staff reader is denied the list', async () => {
    // The participant row survived a revoked access group: board.joined is true
    // but the module read is a management preview.
    getBoard.mockResolvedValue({ ...board, joined: true })
    listTasks.mockRejectedValue(forbidden())
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Preview only')
    expect(wrapper.text()).not.toContain('Could not load module')
    expect(filterButtons(wrapper)).toHaveLength(0)
    wrapper.unmount()
  })

  it('shows a participation state, not an error, for an unjoined non-staff reader', async () => {
    getBoard.mockResolvedValue({ ...board, joined: false, preview: false, canParticipate: false })
    getModule.mockResolvedValue({ ...moduleItem, preview: false, canParticipate: false })
    listTasks.mockRejectedValue(forbidden())
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Join the board to view tasks')
    expect(wrapper.text()).not.toContain('Could not load module')
    expect(filterButtons(wrapper)).toHaveLength(0)
    wrapper.unmount()
  })

  it('keeps a real error for an eligible participant whose list failed', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockRejectedValue(forbidden())
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Could not load module')
    expect(wrapper.text()).not.toContain('Join the board to view tasks')
    wrapper.unmount()
  })
})

describe('ModulePage description rendering', () => {
  it('renders the stored description as safe Markdown in the header', async () => {
    getModule.mockResolvedValue({
      ...moduleItem,
      description: '**bold** and\n\n```python\ndef f():\n  return 1\n```',
    })
    listTasks.mockResolvedValue(page([]))
    const wrapper = await mountPage()

    expect(wrapper.find('.markdown-body').exists()).toBe(true)
    expect(wrapper.find('strong').exists()).toBe(true)
    expect(wrapper.find('.hljs-keyword').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('**bold**')
    expect(wrapper.text()).not.toContain('```')
    wrapper.unmount()
  })

  it('escapes raw HTML in the description instead of rendering it', async () => {
    getModule.mockResolvedValue({ ...moduleItem, description: '<script>alert(1)</script>' })
    listTasks.mockResolvedValue(page([]))
    const wrapper = await mountPage()

    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.text()).toContain('<script>alert(1)</script>')
    wrapper.unmount()
  })
})

describe('ModulePage desktop task grid', () => {
  it('keeps the server task order inside the task card grid', async () => {
    const firstTask: TaskListItem = { ...task, uuid: 'task-a', title: 'Alpha task' }
    const secondTask: TaskListItem = { ...task, uuid: 'task-b', title: 'Beta task' }
    listTasks.mockResolvedValue(page([secondTask, firstTask], 2))

    const wrapper = await mountPage()

    const grid = wrapper.get('[data-slot="module-tasks"]')
    const text = grid.text()

    expect(grid.findAll('a')).toHaveLength(2)
    expect(text.indexOf(secondTask.title)).toBeLessThan(text.indexOf(firstTask.title))

    wrapper.unmount()
  })
})

describe('ModulePage participant completion filters', () => {
  it('defaults to All and sends each explicit completion query', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(page([task]))

    const wrapper = await mountPage()
    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 0 },
      expect.any(AbortSignal),
    )
    expect(filterButton(wrapper, 'All')!.attributes('aria-pressed')).toBe('true')
    expect(filterButton(wrapper, 'Unsolved')!.attributes('aria-pressed')).toBe('false')

    await filterButton(wrapper, 'Unsolved')!.trigger('click')
    await flushPromises()
    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 0, completion: 'UNSOLVED' },
      expect.any(AbortSignal),
    )
    expect(filterButton(wrapper, 'Unsolved')!.attributes('aria-pressed')).toBe('true')
    expect(filterButton(wrapper, 'All')!.attributes('aria-pressed')).toBe('false')

    await filterButton(wrapper, 'Solved')!.trigger('click')
    await flushPromises()
    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 0, completion: 'SOLVED' },
      expect.any(AbortSignal),
    )
    expect(filterButton(wrapper, 'Solved')!.attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('keeps filters out of PENTEST and ATTACK_DEFENSE modules', async () => {
    for (const type of ['PENTEST', 'ATTACK_DEFENSE'] as const) {
      getBoard.mockResolvedValue(participantBoard)
      getModule.mockResolvedValue({
        ...participantModule,
        type,
        allowedTaskTypes: type === 'PENTEST' ? ['PENTEST_REPORT'] : ['EXPLOIT'],
        taskProgress: undefined,
      })
      listTasks.mockResolvedValue(page([]))

      const wrapper = await mountPage()
      expect(filterButtons(wrapper)).toHaveLength(0)
      expect(listTasks).not.toHaveBeenCalled()
      wrapper.unmount()
      listTasks.mockReset()
    }
  })

  it('loads beyond the first 100 tasks and resets the offset when the filter changes', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const firstItems = Array.from({ length: 100 }, (_, index) => ({
      ...task,
      uuid: `task-${index}`,
      title: `Task ${index}`,
    }))
    const secondItems = Array.from({ length: 50 }, (_, index) => ({
      ...task,
      uuid: `task-${index + 100}`,
      title: `Task ${index + 100}`,
    }))
    listTasks
      .mockResolvedValueOnce(page(firstItems, 150, 0))
      .mockResolvedValueOnce(page(secondItems, 150, 100))
      .mockResolvedValue(page([], 0, 0))

    const wrapper = await mountPage()
    expect(wrapper.get('[data-slot="module-tasks"]').findAll('a')).toHaveLength(100)

    const loadMore = filterButton(wrapper, 'Load more')
    expect(loadMore).toBeDefined()
    await loadMore!.trigger('click')
    await flushPromises()

    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 100 },
      expect.any(AbortSignal),
    )
    expect(wrapper.get('[data-slot="module-tasks"]').findAll('a')).toHaveLength(150)
    expect(filterButton(wrapper, 'Load more')).toBeUndefined()

    await filterButton(wrapper, 'Unsolved')!.trigger('click')
    await flushPromises()
    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 0, completion: 'UNSOLVED' },
      expect.any(AbortSignal),
    )
    wrapper.unmount()
  })

  it('deduplicates a shifted server page instead of creating duplicate card keys', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const firstTask = { ...task, uuid: 'task-1', title: 'First task' }
    const newTask = { ...task, uuid: 'task-2', title: 'Second task' }
    listTasks
      .mockResolvedValueOnce(page([firstTask], 2, 0))
      .mockResolvedValueOnce(page([firstTask, newTask], 2, 1))

    const wrapper = await mountPage()
    await filterButton(wrapper, 'Load more')!.trigger('click')
    await flushPromises()

    const cards = wrapper.get('[data-slot="module-tasks"]').findAll('a')
    expect(cards).toHaveLength(2)
    expect(cards.map((card) => card.text())).toEqual([
      expect.stringContaining('First task'),
      expect.stringContaining('Second task'),
    ])
    wrapper.unmount()
  })

  it('never lets a slower old filter response replace the selected filter', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const unsolved = deferred<TaskListResponse>()
    const solved = deferred<TaskListResponse>()
    listTasks
      .mockResolvedValueOnce(page([task]))
      .mockImplementationOnce(() => unsolved.promise)
      .mockImplementationOnce(() => solved.promise)

    const wrapper = await mountPage()
    await filterButton(wrapper, 'Unsolved')!.trigger('click')
    await filterButton(wrapper, 'Solved')!.trigger('click')

    solved.resolve(
      page([{ ...task, uuid: 'solved-1', title: 'Solved target', status: 'SOLVED', solved: true }]),
    )
    await flushPromises()
    unsolved.resolve(page([{ ...task, uuid: 'unsolved-1', title: 'Unsolved stale' }]))
    await flushPromises()

    expect(wrapper.text()).toContain('Solved target')
    expect(wrapper.text()).not.toContain('Unsolved stale')
    expect(filterButton(wrapper, 'Solved')!.attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('preserves the current filter and retries the actual query after an error', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks
      .mockResolvedValueOnce(page([task]))
      .mockRejectedValueOnce(forbidden())
      .mockResolvedValueOnce(page([{ ...task, uuid: 'recovered', title: 'Recovered task' }]))

    const wrapper = await mountPage()
    await filterButton(wrapper, 'Unsolved')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Could not load tasks')
    expect(filterButton(wrapper, 'Unsolved')!.attributes('aria-pressed')).toBe('true')
    const retry = filterButton(wrapper, 'Retry')
    expect(retry).toBeDefined()

    await retry!.trigger('click')
    await flushPromises()

    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 0, completion: 'UNSOLVED' },
      expect.any(AbortSignal),
    )
    expect(wrapper.text()).toContain('Recovered task')
    expect(wrapper.text()).not.toContain('Could not load tasks')
    wrapper.unmount()
  })

  it('retries a failed Load more at the same offset and filter without dropping loaded tasks', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const solvedFirst = Array.from({ length: 100 }, (_, index) => ({
      ...task,
      uuid: `solved-first-${index}`,
      title: `Solved first ${index}`,
      status: 'SOLVED' as const,
      solved: true,
    }))
    const solvedSecond = Array.from({ length: 50 }, (_, index) => ({
      ...task,
      uuid: `solved-second-${index}`,
      title: `Solved second ${index}`,
      status: 'SOLVED' as const,
      solved: true,
    }))
    listTasks
      .mockResolvedValueOnce(page([task], 1, 0))
      .mockResolvedValueOnce(page(solvedFirst, 150, 0))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(page(solvedSecond, 150, 100))

    const wrapper = await mountPage()
    await filterButton(wrapper, 'Solved')!.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-slot="module-tasks"]').findAll('a')).toHaveLength(100)

    await filterButton(wrapper, 'Load more')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Could not load tasks')
    expect(wrapper.get('[data-slot="module-tasks"]').findAll('a')).toHaveLength(100)
    expect(filterButton(wrapper, 'Solved')!.attributes('aria-pressed')).toBe('true')

    await filterButton(wrapper, 'Retry')!.trigger('click')
    await flushPromises()
    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 100, completion: 'SOLVED' },
      expect.any(AbortSignal),
    )
    expect(wrapper.text()).not.toContain('Could not load tasks')
    expect(wrapper.get('[data-slot="module-tasks"]').findAll('a')).toHaveLength(150)
    expect(filterButton(wrapper, 'Solved')!.attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('keeps the unfiltered all-solved module total when a filtered page is empty', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue({
      ...participantModule,
      taskProgress: { solvedTasks: 8, totalTasks: 8 },
    })
    const solvedItems = Array.from({ length: 8 }, (_, index) => ({
      ...task,
      uuid: `solved-${index}`,
      title: `Solved ${index}`,
      status: 'SOLVED' as const,
      solved: true,
    }))
    listTasks
      .mockResolvedValueOnce(page(solvedItems, 8, 0))
      .mockResolvedValueOnce(page([], 0, 0))

    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('8/8 solved')
    expect(wrapper.text()).toContain('Complete')

    await filterButton(wrapper, 'Unsolved')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('No unsolved tasks')
    expect(wrapper.text()).not.toContain('No tasks available')
    expect(wrapper.text()).toContain('8/8 solved')
    expect(wrapper.text()).toContain('Complete')
    expect(filterButton(wrapper, 'Unsolved')).toBeDefined()
    wrapper.unmount()
  })

  it('uses the ruled empty label for a Solved filter with no matches', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValueOnce(page([task])).mockResolvedValue(page([], 0, 0))

    const wrapper = await mountPage()
    await filterButton(wrapper, 'Solved')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('No solved tasks')
    expect(wrapper.text()).not.toContain('No unsolved tasks')
    wrapper.unmount()
  })
})

describe('ModulePage route changes', () => {
  it('reloads once for a new route and ignores the older GetModule response', async () => {
    const first = deferred<Module>()
    const second = deferred<Module>()
    getModule.mockReset()
    getModule.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise)
    listTasks.mockResolvedValue(page([]))

    const wrapper = mount(ModulePage, {
      global: { stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' } } },
    })
    await flushPromises()

    route.params.moduleUuid = 'module-2'
    await nextTick()
    await flushPromises()
    expect(getModule).toHaveBeenCalledTimes(2)

    second.resolve({ ...participantModule, uuid: 'module-2', name: 'Second module' })
    await flushPromises()
    expect(wrapper.text()).toContain('Second module')

    first.resolve({ ...participantModule, uuid: 'module-1', name: 'First module' })
    await flushPromises()
    expect(wrapper.text()).toContain('Second module')
    expect(wrapper.text()).not.toContain('First module')
    wrapper.unmount()
  })

  it('drops a filtered second page when the route changes', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const allFirst = Array.from({ length: 100 }, (_, index) => ({
      ...task,
      uuid: `all-first-${index}`,
      title: `All first ${index}`,
    }))
    const allSecond = Array.from({ length: 50 }, (_, index) => ({
      ...task,
      uuid: `all-second-${index}`,
      title: `All second ${index}`,
    }))
    const solved = Array.from({ length: 40 }, (_, index) => ({
      ...task,
      uuid: `solved-${index}`,
      title: `Solved ${index}`,
      status: 'SOLVED' as const,
      solved: true,
    }))
    listTasks
      .mockResolvedValueOnce(page(allFirst, 150, 0))
      .mockResolvedValueOnce(page(allSecond, 150, 100))
      .mockResolvedValueOnce(page(solved, 40, 0))
      .mockResolvedValueOnce(page([{ ...task, uuid: 'module-2-task', title: 'Second module task' }], 1, 0))

    const wrapper = await mountPage()
    await filterButton(wrapper, 'Load more')!.trigger('click')
    await flushPromises()
    await filterButton(wrapper, 'Solved')!.trigger('click')
    await flushPromises()
    expect(filterButton(wrapper, 'Solved')!.attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-slot="module-tasks"]').findAll('a')).toHaveLength(40)

    route.params.moduleUuid = 'module-2'
    await nextTick()
    await flushPromises()

    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-2',
      { limit: 100, offset: 0 },
      expect.any(AbortSignal),
    )
    expect(filterButton(wrapper, 'All')!.attributes('aria-pressed')).toBe('true')
    expect(wrapper.get('[data-slot="module-tasks"]').findAll('a')).toHaveLength(1)
    expect(wrapper.text()).toContain('Second module task')
    expect(wrapper.text()).not.toContain('Solved 0')
    wrapper.unmount()
  })
})

describe('ModulePage category grouping', () => {
  it('renders real categories in stable first-seen order and keeps server order inside a group', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const items: TaskListItem[] = [
      { ...task, uuid: 'web-1', title: 'Web one', category: 'Web' },
      { ...task, uuid: 'pwn-1', title: 'Pwn one', category: 'Pwn' },
      { ...task, uuid: 'web-2', title: 'Web two', category: 'Web' },
    ]
    listTasks.mockResolvedValue(page(items, 3))

    const wrapper = await mountPage()

    expect(wrapper.findAll('.module-task-group__label').map((label) => label.text())).toEqual([
      'Web',
      'Pwn',
    ])
    expect(wrapper.findAll('.module-task-group__count').map((count) => count.text())).toEqual([
      '2',
      '1',
    ])
    const sections = wrapper.findAll('.module-task-group')
    expect(sections[0]!.findAll('[data-task-uuid]').map((card) => card.attributes('data-task-uuid'))).toEqual([
      'web-1',
      'web-2',
    ])
    expect(sections[1]!.findAll('[data-task-uuid]').map((card) => card.attributes('data-task-uuid'))).toEqual([
      'pwn-1',
    ])
    wrapper.unmount()
  })

  it('uses the uncategorized fallback only for an empty server category', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(
      page([
        { ...task, uuid: 'empty', title: 'No category', category: '' },
        { ...task, uuid: 'other', title: 'Explicit other', category: 'Other' },
      ]),
    )

    const wrapper = await mountPage()

    expect(wrapper.findAll('.module-task-group__label').map((label) => label.text())).toEqual([
      'Uncategorized',
      'Other',
    ])
    wrapper.unmount()
  })
})

describe('ModulePage loaded-task search', () => {
  const searchable: TaskListItem[] = [
    { ...task, uuid: 'sql', title: 'SQL Basics', category: 'SQL Injection' },
    { ...task, uuid: 'xss', title: 'Stored XSS', category: 'XSS' },
    { ...task, uuid: 'warmup', title: 'Warmup', category: '' },
  ]

  it('searches loaded titles and categories and labels the loaded fraction honestly', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(page(searchable, 3))

    const wrapper = await mountPage()
    const search = wrapper.get('input[type="search"]')

    await search.setValue('xss')
    await nextTick()
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(1)
    expect(wrapper.text()).toContain('Stored XSS')
    expect(wrapper.findAll('.module-task-group__label').map((label) => label.text())).toEqual(['XSS'])
    expect(wrapper.get('[data-slot="task-count"]').text()).toBe('Showing 1 of 3 loaded tasks')
    expect(wrapper.text()).not.toContain('results')

    await search.setValue('sql injection')
    await nextTick()
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(1)
    expect(wrapper.text()).toContain('SQL Basics')

    await search.setValue('no such task')
    await nextTick()
    expect(wrapper.text()).toContain('No matching tasks')
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(0)
    const clear = filterButton(wrapper, 'Clear search')
    expect(clear).toBeDefined()
    await clear!.trigger('click')
    await nextTick()
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(3)
    expect(wrapper.find('[data-slot="task-count"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('explicitly labels a partial search and keeps Load more authoritative', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const firstItems = Array.from({ length: 100 }, (_, index) => ({
      ...task,
      uuid: `first-${index}`,
      title: index === 0 ? 'Alpha one' : `Other ${index}`,
      category: 'General',
    }))
    const secondItems = Array.from({ length: 50 }, (_, index) => ({
      ...task,
      uuid: `second-${index}`,
      title: index === 0 ? 'Alpha two' : `Second ${index}`,
      category: 'General',
    }))
    listTasks
      .mockResolvedValueOnce(page(firstItems, 150, 0))
      .mockResolvedValueOnce(page(secondItems, 150, 100))

    const wrapper = await mountPage()
    const search = wrapper.get('input[type="search"]')
    await search.setValue('alpha')
    await nextTick()

    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(1)
    expect(wrapper.get('[data-slot="task-count"]').text()).toBe(
      'Showing 1 of 100 loaded tasks · more tasks not loaded',
    )
    const loadMore = filterButton(wrapper, 'Load more')
    expect(loadMore).toBeDefined()

    await loadMore!.trigger('click')
    await flushPromises()

    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 100 },
      expect.any(AbortSignal),
    )
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(2)
    expect(wrapper.get('[data-slot="task-count"]').text()).toBe('Showing 2 of 150 loaded tasks')
    expect(wrapper.text()).toContain('Alpha two')
    wrapper.unmount()
  })
})

describe('ModulePage selected task and workspace contract', () => {
  it('highlights the task from the route param without requiring it', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(
      page([
        { ...task, uuid: 'task-a', title: 'First task' },
        { ...task, uuid: 'task-b', title: 'Second task' },
      ]),
    )
    route.params.taskUuid = 'task-b'

    const wrapper = await mountPage()

    expect(wrapper.get('[data-task-uuid="task-b"]').attributes('aria-current')).toBe('page')
    expect(wrapper.get('[data-task-uuid="task-b"]').classes()).toContain('task-tile--selected')
    expect(wrapper.get('[data-task-uuid="task-a"]').attributes('aria-current')).toBeUndefined()
    wrapper.unmount()
  })

  it('renders without a selected task when the route has no taskUuid', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(page([task]))

    const wrapper = await mountPage()

    expect(wrapper.get('[data-task-uuid="task-1"]').attributes('aria-current')).toBeUndefined()
    wrapper.unmount()
  })

  it('refreshes module progress and the current page without resetting filter or search', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks
      .mockResolvedValueOnce(page([
        { ...task, uuid: 'alpha', title: 'Alpha task' },
        { ...task, uuid: 'beta', title: 'Beta task' },
      ]))
      .mockResolvedValueOnce(page([
        { ...task, uuid: 'alpha', title: 'Alpha task' },
        { ...task, uuid: 'beta', title: 'Beta task' },
      ]))
      .mockResolvedValueOnce(page([{ ...task, uuid: 'beta', title: 'Beta refreshed' }]))
    const wrapper = await mountPage()

    await filterButton(wrapper, 'Unsolved')!.trigger('click')
    await flushPromises()
    await wrapper.get('input[type="search"]').setValue('beta')
    await nextTick()

    getModule.mockResolvedValue({ ...participantModule, taskProgress: { solvedTasks: 4, totalTasks: 8 } })
    await (wrapper.vm as unknown as { refreshProgress: () => Promise<void> }).refreshProgress()
    await flushPromises()

    expect(getModule).toHaveBeenCalledTimes(2)
    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 0, completion: 'UNSOLVED' },
      expect.any(AbortSignal),
    )
    expect(wrapper.text()).toContain('4/8 solved')
    expect((wrapper.get('input[type="search"]').element as HTMLInputElement).value).toBe('beta')
    expect(wrapper.text()).toContain('Beta refreshed')
    expect(wrapper.text()).not.toContain('Alpha task')
    wrapper.unmount()
  })

  it('drops a stale refresh response after the route changed', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(page([task]))
    const wrapper = await mountPage()

    const stale = deferred<Module>()
    getModule.mockImplementationOnce(() => stale.promise)
    getModule.mockResolvedValue({ ...participantModule, uuid: 'module-2', name: 'Second module' })
    const refresh = (wrapper.vm as unknown as { refreshProgress: () => Promise<void> }).refreshProgress()

    route.params.moduleUuid = 'module-2'
    await nextTick()
    await flushPromises()
    stale.resolve({ ...participantModule, name: 'Stale module' })
    await refresh
    await flushPromises()

    expect(wrapper.text()).toContain('Second module')
    expect(wrapper.text()).not.toContain('Stale module')
    wrapper.unmount()
  })
})

describe('ModulePage scope loss', () => {
  it('clears stale tiles and surfaces the denial when Load more returns 403', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks
      .mockResolvedValueOnce(page([{ ...task, uuid: 'private-1', title: 'Private one' }], 3, 0))
      .mockRejectedValueOnce(forbidden())
      .mockResolvedValueOnce(page([{ ...task, uuid: 'public-1', title: 'Public one' }], 1, 0))

    const wrapper = await mountPage()
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(1)

    await filterButton(wrapper, 'Load more')!.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(0)
    expect(wrapper.text()).not.toContain('Private one')
    expect(wrapper.text()).toContain('Could not load tasks')

    await filterButton(wrapper, 'Retry')!.trigger('click')
    await flushPromises()
    expect(listTasks).toHaveBeenLastCalledWith(
      'board-1',
      'module-1',
      { limit: 100, offset: 0 },
      expect.any(AbortSignal),
    )
    expect(wrapper.text()).toContain('Public one')
    expect(wrapper.text()).not.toContain('Could not load tasks')
    wrapper.unmount()
  })

  it('drops private module content and progress when the refresh is denied', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(page([{ ...task, uuid: 'private-1', title: 'Private one' }]))
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Private one')

    getModule.mockRejectedValueOnce(forbidden())
    await (wrapper.vm as unknown as { refreshProgress: () => Promise<void> }).refreshProgress()
    await flushPromises()

    expect(wrapper.text()).toContain('Could not load module')
    expect(wrapper.text()).not.toContain('Private one')
    expect(wrapper.text()).not.toContain('3/8 solved')
    expect(wrapper.text()).not.toContain('Flag module')
    wrapper.unmount()
  })

  it('keeps the last confirmed content when the refresh fails at the network level', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(page([{ ...task, uuid: 'private-1', title: 'Private one' }]))
    const wrapper = await mountPage()

    getModule.mockRejectedValueOnce(new NetworkError())
    await (wrapper.vm as unknown as { refreshProgress: () => Promise<void> }).refreshProgress()
    await flushPromises()

    expect(wrapper.text()).not.toContain('Could not load module')
    expect(wrapper.text()).toContain('Private one')
    expect(wrapper.text()).toContain('3/8 solved')
    expect(listTasks).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('keeps the previously loaded page extent and selected tile after a refresh', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const firstItems = Array.from({ length: 100 }, (_, index) => ({
      ...task,
      uuid: `task-${index}`,
      title: `Task ${index}`,
    }))
    const secondItems = Array.from({ length: 50 }, (_, index) => ({
      ...task,
      uuid: `task-${index + 100}`,
      title: `Task ${index + 100}`,
    }))
    listTasks
      .mockResolvedValueOnce(page(firstItems, 150, 0))
      .mockResolvedValueOnce(page(secondItems, 150, 100))
      .mockResolvedValueOnce(page(firstItems, 150, 0))
      .mockResolvedValueOnce(page(secondItems, 150, 100))
    route.params.taskUuid = 'task-149'

    const wrapper = await mountPage()
    await filterButton(wrapper, 'Load more')!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(150)

    getModule.mockResolvedValue({ ...participantModule, taskProgress: { solvedTasks: 4, totalTasks: 8 } })
    await (wrapper.vm as unknown as { refreshProgress: () => Promise<void> }).refreshProgress()
    await flushPromises()

    expect(listTasks).toHaveBeenNthCalledWith(
      3,
      'board-1',
      'module-1',
      { limit: 100, offset: 0 },
      expect.any(AbortSignal),
    )
    expect(listTasks).toHaveBeenNthCalledWith(
      4,
      'board-1',
      'module-1',
      { limit: 100, offset: 100 },
      expect.any(AbortSignal),
    )
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(150)
    expect(wrapper.get('[data-task-uuid="task-149"]').attributes('aria-current')).toBe('page')
    expect(wrapper.text()).toContain('4/8 solved')
    wrapper.unmount()
  })

  it('aborts an in-flight task request when the workspace unmounts', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    let signal: AbortSignal | undefined
    listTasks.mockImplementation((_board, _module, _query, requestSignal) => {
      signal = requestSignal
      return new Promise<TaskListResponse>(() => {})
    })

    const wrapper = await mountPage()
    expect(signal?.aborted).toBe(false)
    wrapper.unmount()

    expect(signal?.aborted).toBe(true)
  })
})

describe('ModulePage atomic post-submit refresh', () => {
  it('keeps confirmed tiles mounted while the refresh response is pending', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    listTasks.mockResolvedValue(
      page([
        { ...task, uuid: 'alpha', title: 'Alpha task' },
        { ...task, uuid: 'beta', title: 'Beta task' },
      ]),
    )
    const wrapper = await mountPage()
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(2)

    const pending = deferred<TaskListResponse>()
    listTasks.mockImplementationOnce(() => pending.promise)
    const refresh = (wrapper.vm as unknown as { refreshProgress: () => Promise<void> }).refreshProgress()
    await flushPromises()

    // The grid must not collapse while the replacement page is in flight.
    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(2)
    expect(wrapper.text()).toContain('Alpha task')

    pending.resolve(
      page([
        { ...task, uuid: 'alpha', title: 'Alpha refreshed' },
        { ...task, uuid: 'beta', title: 'Beta task' },
      ]),
    )
    await refresh
    await flushPromises()

    expect(wrapper.findAll('[data-task-uuid]')).toHaveLength(2)
    expect(wrapper.text()).toContain('Alpha refreshed')
    expect(wrapper.text()).not.toContain('Alpha task')
    wrapper.unmount()
  })

  it('never overwrites a newer filter result with a stale refresh response', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue(participantModule)
    const pendingRefresh = deferred<TaskListResponse>()
    listTasks
      .mockResolvedValueOnce(page([{ ...task, uuid: 'all', title: 'All task' }]))
      .mockImplementationOnce(() => pendingRefresh.promise)
      .mockResolvedValueOnce(page([{ ...task, uuid: 'unsolved', title: 'Unsolved task' }], 1, 0))
    const wrapper = await mountPage()

    const refresh = (wrapper.vm as unknown as { refreshProgress: () => Promise<void> }).refreshProgress()
    await flushPromises()
    await filterButton(wrapper, 'Unsolved')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Unsolved task')
    expect(filterButton(wrapper, 'Unsolved')!.attributes('aria-pressed')).toBe('true')

    pendingRefresh.resolve(page([{ ...task, uuid: 'stale', title: 'Stale refresh task' }], 1, 0))
    await refresh
    await flushPromises()

    expect(wrapper.text()).toContain('Unsolved task')
    expect(wrapper.text()).not.toContain('Stale refresh task')
    expect(filterButton(wrapper, 'Unsolved')!.attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })
})

describe('ModulePage header cleanup', () => {
  it('omits the universal Refresh action, generic description, empty dates and FLAG format caption', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue({
      ...participantModule,
      description: '',
      startsAt: undefined,
      endsAt: undefined,
    })
    listTasks.mockResolvedValue(page([task]))

    const wrapper = await mountPage()

    expect(filterButton(wrapper, 'Refresh')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Tasks module')
    expect(wrapper.text()).not.toContain('Active')
    expect(wrapper.text()).not.toContain('Invalid Date')
    expect(wrapper.text()).not.toContain('Flag challenges')
    expect(wrapper.get('#tasks-heading').classes()).toContain('sr-only')
    wrapper.unmount()
  })

  it('keeps a meaningful format caption for non-FLAG task modules', async () => {
    getBoard.mockResolvedValue(participantBoard)
    getModule.mockResolvedValue({
      ...participantModule,
      allowedTaskTypes: ['MANUAL'],
    })
    listTasks.mockResolvedValue(page([task]))

    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Manual review')
    wrapper.unmount()
  })
})
