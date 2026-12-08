import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useStudioTaskList } from '@/features/admin/studio/useStudioTaskList'
import { boardsApi } from '@/features/boards/api/boards'
import type { AdminTask } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'
const moduleUuid = '33333333-3333-4333-8333-333333333333'
const otherModuleUuid = '55555555-5555-4555-8555-555555555555'

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: { listAdminTasks: vi.fn() },
}))

const listAdminTasks = vi.mocked(boardsApi.listAdminTasks)

function task(index: number, overrides: Partial<AdminTask> = {}): AdminTask {
  return {
    uuid: `task-${index}`,
    moduleUuid,
    type: 'FLAG',
    title: `Task ${index}`,
    category: index % 2 === 0 ? 'web' : 'pwn',
    description: '',
    points: 100,
    status: 'AVAILABLE',
    solved: false,
    instanceRequired: false,
    attachments: [],
    submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
    instance: { required: false, status: 'NOT_CREATED', canStart: false },
    visible: index % 3 !== 0,
    answerConfiguration: { configured: true, acceptedAnswersCount: 1 },
    instanceConfig: { enabled: false },
    ...overrides,
  }
}

function page(items: AdminTask[], total = items.length, offset = 0) {
  return { items, total, limit: 100, offset }
}

function mountList(options: Partial<Parameters<typeof useStudioTaskList>[0]> = {}) {
  const scope = effectScope()
  const list = scope.run(() =>
    useStudioTaskList({ boardUuid, moduleUuid, searchDebounceMs: 0, ...options }),
  )!
  return { list, scope }
}

beforeEach(() => {
  listAdminTasks.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useStudioTaskList server paging', () => {
  it('walks every real server page instead of trusting a single page', async () => {
    listAdminTasks
      .mockResolvedValueOnce(page(Array.from({ length: 100 }, (_, index) => task(index)), 150, 0))
      .mockResolvedValueOnce(page(Array.from({ length: 50 }, (_, index) => task(100 + index)), 150, 100))

    const { list, scope } = mountList()
    await flushPromises()

    expect(listAdminTasks).toHaveBeenCalledTimes(2)
    expect(listAdminTasks.mock.calls[0]).toEqual([boardUuid, moduleUuid, { limit: 100, offset: 0, query: undefined }])
    expect(listAdminTasks.mock.calls[1]).toEqual([boardUuid, moduleUuid, { limit: 100, offset: 100, query: undefined }])
    expect(list.tasks.value).toHaveLength(150)
    expect(list.loading.value).toBe(false)
    expect(list.truncated.value).toBe(false)
    expect(list.resultLabel.value).toBe('150 tasks')
    scope.stop()
  })

  it('stops at the page cap and reports the truncated set instead of hiding tasks silently', async () => {
    listAdminTasks.mockResolvedValue(page(Array.from({ length: 100 }, (_, index) => task(index)), 100000))

    const { list, scope } = mountList({ maxPages: 3 })
    await flushPromises()

    expect(listAdminTasks).toHaveBeenCalledTimes(3)
    expect(list.tasks.value).toHaveLength(300)
    expect(list.truncated.value).toBe(true)
    scope.stop()
  })

  it('sends the title search to the server and keeps one composed filter state', async () => {
    listAdminTasks.mockResolvedValue(page([task(1, { title: 'SQL injection' })]))
    const { list, scope } = mountList()
    await flushPromises()
    listAdminTasks.mockClear()

    list.searchInput.value = 'sql'
    await flushPromises()

    expect(listAdminTasks).toHaveBeenCalledWith(boardUuid, moduleUuid, {
      limit: 100, offset: 0, query: 'sql',
    })
    expect(list.filters.value.query).toBe('sql')
    scope.stop()
  })

  it('debounces typing so a search does not fire a walk per keystroke', async () => {
    vi.useFakeTimers()
    listAdminTasks.mockResolvedValue(page([task(1)]))
    const { list, scope } = mountList({ searchDebounceMs: 300 })
    await vi.advanceTimersByTimeAsync(0)
    listAdminTasks.mockClear()

    list.searchInput.value = 's'
    list.searchInput.value = 'sq'
    list.searchInput.value = 'sql'
    await vi.advanceTimersByTimeAsync(299)
    expect(listAdminTasks).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(listAdminTasks).toHaveBeenCalledTimes(1)
    expect(listAdminTasks.mock.calls[0][2]).toMatchObject({ query: 'sql' })
    scope.stop()
  })
})

describe('useStudioTaskList guards', () => {
  it('ignores a late response from a superseded request', async () => {
    let resolveFirst: (value: ReturnType<typeof page>) => void = () => {}
    listAdminTasks
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
      .mockResolvedValueOnce(page([task(9, { title: 'Newest' })]))

    const { list, scope } = mountList()
    await flushPromises()
    await list.reload()
    await flushPromises()
    expect(list.tasks.value.map((entry) => entry.title)).toEqual(['Newest'])

    resolveFirst(page([task(1, { title: 'Stale' })]))
    await flushPromises()
    expect(list.tasks.value.map((entry) => entry.title)).toEqual(['Newest'])
    scope.stop()
  })

  it('clears the previous scope immediately when the module changes', async () => {
    listAdminTasks.mockResolvedValueOnce(page([task(1)]))
    const { list, scope } = mountList()
    await flushPromises()
    expect(list.tasks.value).toHaveLength(1)

    listAdminTasks.mockResolvedValueOnce(page([task(2, { moduleUuid: otherModuleUuid })]))
    list.setScope({ boardUuid, moduleUuid: otherModuleUuid })
    expect(list.tasks.value).toHaveLength(0)

    await flushPromises()
    expect(listAdminTasks).toHaveBeenLastCalledWith(boardUuid, otherModuleUuid, expect.anything())
    // Exactly one read for the new scope: no duplicate from the reset input.
    expect(listAdminTasks).toHaveBeenCalledTimes(2)
    expect(list.tasks.value.map((entry) => entry.uuid)).toEqual(['task-2'])
    scope.stop()
  })

  it('keeps usable rows when a refresh fails, and blocks on the first failure', async () => {
    listAdminTasks.mockResolvedValueOnce(page([task(1)]))
    const { list, scope } = mountList()
    await flushPromises()

    const failure = new Error('network down')
    listAdminTasks.mockRejectedValueOnce(failure)
    await list.reload()
    expect(list.error.value).toBe(failure)
    expect(list.tasks.value).toHaveLength(1)

    const empty = mountList()
    listAdminTasks.mockRejectedValueOnce(failure)
    await empty.list.reload()
    expect(empty.list.error.value).toBe(failure)
    expect(empty.list.tasks.value).toHaveLength(0)
    expect(empty.list.loading.value).toBe(false)
    empty.scope.stop()
    scope.stop()
  })
})

describe('useStudioTaskList filters and rows', () => {
  it('composes category and publication filters over the loaded set without refetching', async () => {
    listAdminTasks.mockResolvedValue(page([
      task(1, { category: 'web', visible: true }),
      task(2, { category: 'pwn', visible: false }),
      task(3, { category: 'web', visible: false }),
    ]))
    const { list, scope } = mountList()
    await flushPromises()

    list.setCategory('web')
    list.setPublication('DRAFT')
    await flushPromises()

    expect(listAdminTasks).toHaveBeenCalledTimes(1)
    expect(list.filtered.value.map((entry) => entry.uuid)).toEqual(['task-3'])
    expect(list.resultLabel.value).toBe('1 of 3 tasks')
    expect(list.hasFilters.value).toBe(true)
    scope.stop()
  })

  it('resets to the first page on a filter change and clamps an out-of-range page', async () => {
    listAdminTasks.mockResolvedValue(page(Array.from({ length: 120 }, (_, index) => task(index))))
    const { list, scope } = mountList()
    await flushPromises()

    list.setPage(3)
    expect(list.currentPage.value).toBe(3)
    list.setPage(99)
    expect(list.currentPage.value).toBe(3)
    list.setCategory('web')
    expect(list.currentPage.value).toBe(1)
    scope.stop()
  })

  it('updates one row from the authoritative response and drops a deleted row', async () => {
    listAdminTasks.mockResolvedValue(page([task(1, { visible: false }), task(2)]))
    const { list, scope } = mountList()
    await flushPromises()

    list.applyTask(task(1, { visible: true, title: 'Published task' }))
    expect(list.tasks.value[0]).toMatchObject({ title: 'Published task', visible: true })
    expect(list.tasks.value).toHaveLength(2)

    list.removeTask('task-2')
    expect(list.tasks.value.map((entry) => entry.uuid)).toEqual(['task-1'])
    expect(listAdminTasks).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('clears filters and the server search together', async () => {
    listAdminTasks.mockResolvedValue(page([task(1)]))
    const { list, scope } = mountList()
    await flushPromises()

    list.searchInput.value = 'task'
    await flushPromises()
    list.setCategory('web')
    list.setPublication('PUBLISHED')
    listAdminTasks.mockClear()

    await list.clearFilters()

    expect(list.filters.value).toEqual({ query: '', category: '', publication: 'ALL' })
    expect(list.searchInput.value).toBe('')
    expect(list.hasFilters.value).toBe(false)
    expect(listAdminTasks).toHaveBeenCalledWith(boardUuid, moduleUuid, {
      limit: 100, offset: 0, query: undefined,
    })
    expect(listAdminTasks).toHaveBeenCalledTimes(1)
    scope.stop()
  })
})
