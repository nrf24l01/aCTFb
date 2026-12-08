import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { boardsApi } from '@/features/boards/api/boards'
import { useScoreboardMatrix } from '@/features/boards/scoreboard/useScoreboardMatrix'
import { ApiError, NetworkError } from '@/shared/api/errors'
import type { ApiErrorBody, ScoreboardMatrixResponse } from '@/shared/types/api'

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: { getScoreboardMatrix: vi.fn() },
}))

const session = vi.hoisted(() => ({
  value: null as null | { status: string; user: { uuid: string } | null },
}))

vi.mock('@/features/auth/session', async () => {
  const { reactive } = await import('vue')
  session.value = reactive({ status: 'authenticated', user: { uuid: 'user-1' } })
  return { useSession: () => ({ state: session.value }) }
})

const getScoreboardMatrix = vi.mocked(boardsApi.getScoreboardMatrix)

function apiError(status: number, code: string): ApiError {
  const body: ApiErrorBody = {
    code,
    message: code,
    traceId: '',
    timestamp: '',
    path: '/api/v2/boards/board-1/scoreboard/matrix',
  }
  return new ApiError(status, body)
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

function matrixResponse(overrides: Partial<ScoreboardMatrixResponse> = {}): ScoreboardMatrixResponse {
  return {
    boardUuid: 'board-1',
    updatedAt: '2026-12-07T10:00:00Z',
    limit: 50,
    offset: 0,
    total: 3,
    columnLimit: 150,
    columnOffset: 0,
    columnsTotal: 2,
    columns: [
      {
        taskUuid: 't-1',
        moduleUuid: 'm-1',
        moduleName: 'Web',
        category: 'Warmup',
        title: 'Intro',
        points: 100,
      },
      {
        taskUuid: 't-2',
        moduleUuid: 'm-1',
        moduleName: 'Web',
        category: 'Warmup',
        title: 'Cookies',
        points: 200,
      },
    ],
    items: [
      {
        place: 1,
        subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' },
        score: 1500,
        solvedCount: 2,
        cells: [
          { taskUuid: 't-1', awardedPoints: 100 },
          { taskUuid: 't-2', awardedPoints: 40 },
        ],
      },
      {
        place: 1,
        subject: { type: 'USER', uuid: 'u-2', name: 'Null Pointer' },
        score: 1500,
        solvedCount: 1,
        cells: [{ taskUuid: 't-2', awardedPoints: 200 }],
      },
      {
        place: 3,
        subject: { type: 'USER', uuid: 'u-3', name: 'Your team' },
        score: 1100,
        solvedCount: 0,
        cells: [],
      },
    ],
    scoreSemantics: 'BOARD_TOTAL',
    solvedCountScope: 'VISIBLE_COLUMNS',
    historyAvailable: false,
    ...overrides,
  }
}

const boardUuid = ref('board-1')
const enabled = ref(true)
let state: ReturnType<typeof useScoreboardMatrix>

const Host = defineComponent({
  setup() {
    state = useScoreboardMatrix({
      boardUuid: computed(() => boardUuid.value),
      enabled: computed(() => enabled.value),
    })
    return () => h('div')
  },
})

function mountHost() {
  return mount(Host)
}

beforeEach(() => {
  vi.clearAllMocks()
  boardUuid.value = 'board-1'
  enabled.value = true
  session.value!.status = 'authenticated'
  session.value!.user = { uuid: 'user-1' }
})

describe('useScoreboardMatrix loading', () => {
  it('requests the documented bounded page and keeps the canonical rows', async () => {
    getScoreboardMatrix.mockResolvedValue(matrixResponse())
    const wrapper = mountHost()
    await flushPromises()

    expect(getScoreboardMatrix).toHaveBeenCalledWith('board-1', {
      limit: 50,
      offset: 0,
      columnLimit: 150,
      columnOffset: 0,
    })
    expect(state.matrix.value?.items.map((row) => row.place)).toEqual([1, 1, 3])
    expect(state.matrix.value?.items[0]?.score).toBe(1500)
    expect(state.matrix.value?.scoreSemantics).toBe('BOARD_TOTAL')
    expect(state.loading.value).toBe(false)
    expect(state.error.value).toBeNull()
    wrapper.unmount()
  })

  it('does not request the matrix while the view is not selected', async () => {
    enabled.value = false
    const wrapper = mountHost()
    await flushPromises()

    expect(getScoreboardMatrix).not.toHaveBeenCalled()
    expect(state.matrix.value).toBeNull()
    wrapper.unmount()
  })

  it('keeps the current page while a column page request is running', async () => {
    getScoreboardMatrix.mockResolvedValueOnce(matrixResponse())
    const wrapper = mountHost()
    await flushPromises()

    const nextPage = deferred<ScoreboardMatrixResponse>()
    getScoreboardMatrix.mockReturnValueOnce(nextPage.promise)
    state.setColumnOffset(150)
    await flushPromises()

    // The previous page and its geometry stay until the server answers.
    expect(state.matrix.value?.columns).toHaveLength(2)
    expect(state.refreshing.value).toBe(true)

    nextPage.resolve(matrixResponse({ columnOffset: 150, columnsTotal: 320 }))
    await flushPromises()

    expect(getScoreboardMatrix).toHaveBeenLastCalledWith('board-1', {
      limit: 50,
      offset: 0,
      columnLimit: 150,
      columnOffset: 150,
    })
    expect(state.matrix.value?.columnOffset).toBe(150)
    expect(state.refreshing.value).toBe(false)
    wrapper.unmount()
  })

  it('pages rows independently from the applied server page', async () => {
    getScoreboardMatrix.mockResolvedValue(matrixResponse())
    const wrapper = mountHost()
    await flushPromises()

    state.nextRowPage()
    await flushPromises()
    expect(getScoreboardMatrix).toHaveBeenLastCalledWith('board-1', {
      limit: 50,
      offset: 3,
      columnLimit: 150,
      columnOffset: 0,
    })

    state.previousRowPage()
    await flushPromises()
    expect(getScoreboardMatrix).toHaveBeenLastCalledWith('board-1', {
      limit: 50,
      offset: 0,
      columnLimit: 150,
      columnOffset: 0,
    })
    wrapper.unmount()
  })
})

describe('useScoreboardMatrix error handling', () => {
  it('purges the matrix when the rating is hidden', async () => {
    getScoreboardMatrix.mockRejectedValue(apiError(403, 'RATING_HIDDEN'))
    const wrapper = mountHost()
    await flushPromises()

    expect(state.matrix.value).toBeNull()
    expect(state.hidden.value).toBe(true)
    expect(state.loading.value).toBe(false)
    wrapper.unmount()
  })

  it('reports a denial without participant eligibility as no matrix', async () => {
    getScoreboardMatrix.mockRejectedValue(apiError(403, 'BOARD_ACCESS_DENIED'))
    const wrapper = mountHost()
    await flushPromises()

    expect(state.matrix.value).toBeNull()
    expect(state.forbidden.value).toBe(true)
    wrapper.unmount()
  })

  it('keeps the last matrix and its canonical timestamp when a refresh fails', async () => {
    getScoreboardMatrix.mockResolvedValueOnce(matrixResponse())
    const wrapper = mountHost()
    await flushPromises()

    getScoreboardMatrix.mockRejectedValueOnce(new NetworkError())
    await state.refresh()
    await flushPromises()

    expect(state.matrix.value?.updatedAt).toBe('2026-12-07T10:00:00Z')
    expect(state.matrix.value?.items).toHaveLength(3)
    expect(state.error.value).toBeInstanceOf(NetworkError)
    wrapper.unmount()
  })

  it('clears the matrix and pages for a different account', async () => {
    getScoreboardMatrix.mockResolvedValueOnce(matrixResponse())
    const wrapper = mountHost()
    await flushPromises()

    getScoreboardMatrix.mockResolvedValue(matrixResponse({ columnOffset: 150, columnsTotal: 320 }))
    state.setColumnOffset(150)
    await flushPromises()

    getScoreboardMatrix.mockResolvedValueOnce(
      matrixResponse({
        columnOffset: 0,
        items: [
          {
            place: 1,
            subject: { type: 'USER', uuid: 'other', name: 'Other account' },
            score: 10,
            solvedCount: 0,
            cells: [],
          },
        ],
      }),
    )
    session.value!.user = { uuid: 'user-2' }
    await flushPromises()

    expect(state.matrix.value?.items[0]?.subject.uuid).toBe('other')
    // A new account starts at the first page, not the previous account's page.
    expect(getScoreboardMatrix).toHaveBeenLastCalledWith('board-1', {
      limit: 50,
      offset: 0,
      columnLimit: 150,
      columnOffset: 0,
    })
    wrapper.unmount()
  })
})

describe('useScoreboardMatrix scope guards', () => {
  it('ignores an in-flight response for the previous board', async () => {
    const slow = deferred<ScoreboardMatrixResponse>()
    getScoreboardMatrix.mockReturnValueOnce(slow.promise)
    const wrapper = mountHost()
    await flushPromises()

    getScoreboardMatrix.mockResolvedValueOnce(
      matrixResponse({
        boardUuid: 'board-2',
        items: [
          {
            place: 1,
            subject: { type: 'USER', uuid: 'new', name: 'New board row' },
            score: 2,
            solvedCount: 0,
            cells: [],
          },
        ],
      }),
    )
    boardUuid.value = 'board-2'
    await flushPromises()

    slow.resolve(matrixResponse())
    await flushPromises()

    expect(state.matrix.value?.boardUuid).toBe('board-2')
    expect(state.matrix.value?.items[0]?.subject.name).toBe('New board row')
    wrapper.unmount()
  })

  it('ignores a response that arrives after unmount', async () => {
    const pending = deferred<ScoreboardMatrixResponse>()
    getScoreboardMatrix.mockReturnValueOnce(pending.promise)
    const wrapper = mountHost()
    wrapper.unmount()

    pending.resolve(matrixResponse())
    await flushPromises()

    expect(state.matrix.value).toBeNull()
  })

  it('re-reads a stale matrix once on focus and coalesces the next signal', async () => {
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    getScoreboardMatrix.mockResolvedValueOnce(matrixResponse())
    const wrapper = mountHost()
    await flushPromises()
    expect(getScoreboardMatrix).toHaveBeenCalledTimes(1)

    const pending = deferred<ScoreboardMatrixResponse>()
    getScoreboardMatrix.mockReturnValueOnce(pending.promise)
    now.mockReturnValue(1_000_000 + 61_000)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(getScoreboardMatrix).toHaveBeenCalledTimes(2)

    // The in-flight refresh blocks a second signal: no request storm.
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(getScoreboardMatrix).toHaveBeenCalledTimes(2)

    pending.resolve(matrixResponse({ updatedAt: '2026-12-07T10:05:00Z' }))
    await flushPromises()
    expect(state.matrix.value?.updatedAt).toBe('2026-12-07T10:05:00Z')
    now.mockRestore()
    wrapper.unmount()
  })
})
