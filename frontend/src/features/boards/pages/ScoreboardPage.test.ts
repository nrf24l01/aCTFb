import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { useRoute } from 'vue-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ScoreboardPage from '@/features/boards/pages/ScoreboardPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { ApiError, NetworkError } from '@/shared/api/errors'
import type {
  ApiErrorBody,
  Board,
  ScoreboardItem,
  ScoreboardMatrixResponse,
  ScoreboardResponse,
} from '@/shared/types/api'

vi.mock('vue-router', async () => {
  const { reactive } = await import('vue')
  const route = reactive({
    params: { boardUuid: 'board-1' },
    fullPath: '/boards/board-1/scoreboard',
  })
  return { useRoute: () => route }
})

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getBoard: vi.fn(),
    getScoreboard: vi.fn(),
    getMyScoreboardEntry: vi.fn(),
    getScoreboardMatrix: vi.fn(),
  },
}))

const session = vi.hoisted(() => ({
  value: null as null | { status: string; user: { uuid: string } | null },
}))

vi.mock('@/features/auth/session', async () => {
  const { reactive } = await import('vue')
  session.value = reactive({ status: 'authenticated', user: { uuid: 'user-1' } })
  return { useSession: () => ({ state: session.value }) }
})

const route = useRoute() as unknown as {
  params: { boardUuid: string }
  fullPath: string
}
const getBoard = vi.mocked(boardsApi.getBoard)
const getScoreboard = vi.mocked(boardsApi.getScoreboard)
const getMyScoreboardEntry = vi.mocked(boardsApi.getMyScoreboardEntry)
const getScoreboardMatrix = vi.mocked(boardsApi.getScoreboardMatrix)

function apiError(status: number, code: string, message = code): ApiError {
  const body: ApiErrorBody = {
    code,
    message,
    traceId: '',
    timestamp: '',
    path: '/api/v2/boards/board-1/scoreboard',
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

/** happy-dom reports a 1024px viewport, so every page test sets its own. */
function setViewportWidth(width: number) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      const min = /min-width:\s*(\d+)px/.exec(query)
      const matches = min ? width >= Number(min[1]) : false
      return {
        matches,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }
    },
  })
}

const board: Board = {
  uuid: 'board-1',
  slug: 'demo-board',
  name: 'Demo board',
  moduleTypes: ['TASKS'],
  modulesCount: 2,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  status: 'ACTIVE',
  rating: { visibility: 'PUBLIC' },
  joined: true,
  description: '',
  visibility: 'PUBLIC',
  preview: false,
  canParticipate: true,
}

const items: ScoreboardItem[] = [
  { place: 1, subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' }, score: 1500 },
  { place: 1, subject: { type: 'USER', uuid: 'u-2', name: 'Null Pointer' }, score: 1500 },
  { place: 3, subject: { type: 'USER', uuid: 'u-3', name: 'Your team' }, score: 1100 },
]

const scoreboard: ScoreboardResponse = { items, updatedAt: '2026-12-07T10:00:00Z' }
const own = items[2]!

const matrix: ScoreboardMatrixResponse = {
  boardUuid: 'board-1',
  updatedAt: '2026-12-07T10:00:00Z',
  limit: 50,
  offset: 0,
  total: 3,
  columnLimit: 150,
  columnOffset: 0,
  columnsTotal: 2,
  columns: [
    { taskUuid: 't-1', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Intro', points: 100 },
    { taskUuid: 't-2', moduleUuid: 'm-1', moduleName: 'Web', category: 'Warmup', title: 'Cookies', points: 200 },
  ],
  items: [
    {
      place: 1,
      subject: { type: 'USER', uuid: 'u-1', name: 'Kernel Panic' },
      score: 1500,
      solvedCount: 1,
      cells: [{ taskUuid: 't-1', awardedPoints: 100 }],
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
}

function mountPage() {
  return mount(ScoreboardPage, {
    global: { stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' } } },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  setViewportWidth(390)
  route.params.boardUuid = 'board-1'
  route.fullPath = '/boards/board-1/scoreboard'
  session.value!.status = 'authenticated'
  session.value!.user = { uuid: 'user-1' }
  getBoard.mockResolvedValue(board)
  getScoreboard.mockResolvedValue(scoreboard)
  getMyScoreboardEntry.mockResolvedValue(own)
  getScoreboardMatrix.mockResolvedValue(matrix)
})

describe('ScoreboardPage canonical ranking', () => {
  it('renders the server places, ties and scores in server order', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(3)
    expect(rows.map((row) => row.findAll('td')[0]?.text())).toEqual(['1', '1', '3'])
    expect(rows.map((row) => row.findAll('td')[2]?.text())).toEqual(['1500', '1500', '1100'])
    expect(wrapper.text()).toContain('3 participants')
    expect(wrapper.text()).toContain('Updated 07 Dec 2026, 10:00 UTC')
    wrapper.unmount()
  })

  it('marks the own USER row with the self tokens and a textual marker', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows[2]?.attributes('data-own')).toBe('true')
    expect(rows[2]?.classes()).toContain('bg-scoreboard-self')
    expect(rows[2]?.text()).toContain('You')
    expect(rows[0]?.attributes('data-own')).toBeUndefined()
    wrapper.unmount()
  })

  it('matches a TEAM own row by type + uuid and labels the board as a team ranking', async () => {
    const teamItems: ScoreboardItem[] = [
      { place: 1, subject: { type: 'TEAM', uuid: 't-1', name: 'Blue' }, score: 900 },
      { place: 2, subject: { type: 'TEAM', uuid: 't-2', name: 'Red' }, score: 400 },
    ]
    getBoard.mockResolvedValue({ ...board, participationMode: 'TEAM' })
    getScoreboard.mockResolvedValue({ items: teamItems, updatedAt: '2026-12-07T10:00:00Z' })
    getMyScoreboardEntry.mockResolvedValue(teamItems[1]!)

    const wrapper = mountPage()
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows[1]?.attributes('data-own')).toBe('true')
    expect(rows[0]?.attributes('data-own')).toBeUndefined()
    expect(wrapper.text()).toContain('Board ranking · Teams')
    expect(wrapper.text()).toContain('2 teams')
    wrapper.unmount()
  })

  it('searches locally without renumbering canonical ranks', async () => {
    const wrapper = mountPage()
    await flushPromises()

    await wrapper.get('input[type="search"]').setValue('null')

    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.findAll('td')[0]?.text()).toBe('1')
    expect(rows[0]?.text()).toContain('Null Pointer')
    expect(wrapper.text()).toContain('1 of 3 participants')
    expect(wrapper.text()).toContain('hidden by your search')
    expect(wrapper.get('[data-slot="own-place"]').text()).toContain('Your place: 3')
    wrapper.unmount()
  })

  it('reports an empty search result and clears the query', async () => {
    const wrapper = mountPage()
    await flushPromises()

    await wrapper.get('input[type="search"]').setValue('no-such-participant')
    expect(wrapper.text()).toContain('No participant matches “no-such-participant”')

    await wrapper.findAll('button').find((button) => button.text() === 'Clear search')!.trigger('click')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    wrapper.unmount()
  })
})

describe('ScoreboardPage hidden and error states', () => {
  it('hides the ranking when the board policy hides rating and never queries scores', async () => {
    getBoard.mockResolvedValue({ ...board, rating: { visibility: 'HIDDEN' } })
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Rating is hidden')
    expect(wrapper.text()).not.toContain('1500')
    expect(getScoreboard).not.toHaveBeenCalled()
    expect(getMyScoreboardEntry).not.toHaveBeenCalled()
    expect(getScoreboardMatrix).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('renders the honest hidden state when the server refuses with 403 RATING_HIDDEN', async () => {
    getScoreboard.mockRejectedValue(apiError(403, 'RATING_HIDDEN', 'Rating hidden'))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Rating is hidden')
    expect(wrapper.text()).not.toContain('1500')
    expect(getMyScoreboardEntry).not.toHaveBeenCalled()
    expect(wrapper.find('tbody').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the sign-in state instead of an empty ranking for an anonymous reader', async () => {
    getScoreboard.mockRejectedValue(apiError(401, 'UNAUTHORIZED', 'Authentication required'))
    session.value!.status = 'anonymous'
    session.value!.user = null
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Sign in to see the scoreboard')
    expect(wrapper.find('tbody').exists()).toBe(false)
    wrapper.unmount()
  })

  it('distinguishes not-joined from a load error and keeps the real ranking', async () => {
    getMyScoreboardEntry.mockRejectedValue(apiError(403, 'BOARD_ACCESS_DENIED', 'Board access denied'))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('You are not participating in this board yet')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    expect(wrapper.text()).not.toContain('Your place:')
    wrapper.unmount()
  })

  it('explains a staff preview instead of offering to join', async () => {
    getBoard.mockResolvedValue({ ...board, preview: true, joined: false })
    getMyScoreboardEntry.mockRejectedValue(apiError(403, 'BOARD_ACCESS_DENIED', 'Board access denied'))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('staff preview')
    expect(wrapper.text()).not.toContain('You are not participating in this board yet')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    wrapper.unmount()
  })

  it('keeps the ranking and reports an own-place server failure without a fake zero', async () => {
    getMyScoreboardEntry.mockRejectedValue(apiError(500, 'INTERNAL_ERROR', 'Internal server error'))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Your own place could not be loaded')
    expect(wrapper.text()).not.toContain('Your place:')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    expect(wrapper.find('[data-own="true"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows the real own place when the own row is outside the returned list', async () => {
    getMyScoreboardEntry.mockResolvedValue({
      place: 7,
      subject: { type: 'USER', uuid: 'u-9', name: 'Late entry' },
      score: 300,
    })
    const wrapper = mountPage()
    await flushPromises()

    const standing = wrapper.get('[data-slot="own-place"]')
    expect(standing.text()).toContain('Your place: 7 · 300 pts')
    expect(standing.text()).toContain('not in the returned ranking list')
    expect(wrapper.find('[data-own="true"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('does not rank a zero-score own entry the server omitted from the list', async () => {
    getMyScoreboardEntry.mockResolvedValue({
      place: 1,
      subject: { type: 'USER', uuid: 'u-9', name: 'Newcomer' },
      score: 0,
    })
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('You have no accepted score yet')
    expect(wrapper.text()).not.toContain('Your place:')
    wrapper.unmount()
  })

  it('renders the real network error and recovers on retry', async () => {
    getBoard.mockRejectedValueOnce(new NetworkError())
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Could not load the scoreboard')
    expect(wrapper.text()).toContain('Network error. Check your connection and try again.')

    await wrapper.findAll('button').find((button) => button.text() === 'Retry')!.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    wrapper.unmount()
  })

  it('keeps the last successful ranking when a manual update fails', async () => {
    const wrapper = mountPage()
    await flushPromises()

    getScoreboard.mockRejectedValueOnce(new NetworkError())
    await wrapper.findAll('button').find((button) => button.text() === 'Update')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Could not update the ranking')
    expect(wrapper.text()).toContain('Showing the last successful ranking')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    wrapper.unmount()
  })

  it('shows an empty ranking state without inventing rows', async () => {
    getScoreboard.mockResolvedValue({ items: [], updatedAt: '2026-12-07T10:00:00Z' })
    getMyScoreboardEntry.mockRejectedValue(apiError(403, 'BOARD_ACCESS_DENIED', 'Board access denied'))
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('No ranked participants yet')
    expect(wrapper.find('tbody').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('ScoreboardPage scope and stale-response guards', () => {
  it('ignores a slow scoreboard response for the previous board after a route change', async () => {
    const slowScoreboard = deferred<ScoreboardResponse>()
    getBoard.mockImplementation(async (uuid) => ({ ...board, uuid, name: uuid === 'board-1' ? 'Board one' : 'Board two' }))
    getScoreboard.mockImplementation((uuid) =>
      uuid === 'board-1'
        ? slowScoreboard.promise
        : Promise.resolve({
            items: [{ place: 1, subject: { type: 'USER', uuid: 'new', name: 'New row' }, score: 2 }],
            updatedAt: '2026-12-07T10:00:00Z',
          }),
    )
    getMyScoreboardEntry.mockImplementation(async (uuid) =>
      uuid === 'board-1'
        ? { place: 1, subject: { type: 'USER', uuid: 'old', name: 'Old row' }, score: 1 }
        : { place: 1, subject: { type: 'USER', uuid: 'new', name: 'New row' }, score: 2 },
    )

    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.text()).toContain('Board one')

    route.params.boardUuid = 'board-2'
    await nextTick()
    await flushPromises()

    expect(wrapper.text()).toContain('New row')
    expect(wrapper.text()).toContain('Board two')

    slowScoreboard.resolve({
      items: [{ place: 1, subject: { type: 'USER', uuid: 'old', name: 'Old row' }, score: 1 }],
      updatedAt: '2026-12-07T09:00:00Z',
    })
    await flushPromises()

    expect(wrapper.text()).toContain('New row')
    expect(wrapper.text()).not.toContain('Old row')
    expect(wrapper.text()).not.toContain('Board one')
    wrapper.unmount()
  })

  it('clears the ranking when the session is lost', async () => {
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.text()).toContain('Kernel Panic')

    session.value!.status = 'anonymous'
    session.value!.user = null
    await nextTick()

    expect(wrapper.text()).not.toContain('Kernel Panic')
    expect(wrapper.text()).not.toContain('Your place:')
    expect(wrapper.text()).toContain('Sign in to see the scoreboard')
    wrapper.unmount()
  })

  it('drops an in-flight ranking response when the session is lost', async () => {
    const pendingScoreboard = deferred<ScoreboardResponse>()
    getScoreboard.mockReturnValue(pendingScoreboard.promise)
    const wrapper = mountPage()
    await flushPromises()

    session.value!.status = 'anonymous'
    session.value!.user = null
    await nextTick()

    pendingScoreboard.resolve(scoreboard)
    await flushPromises()

    expect(wrapper.text()).not.toContain('Kernel Panic')
    expect(wrapper.text()).toContain('Sign in to see the scoreboard')
    wrapper.unmount()
  })

  it('reloads for a different account instead of keeping the previous own row', async () => {
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.findAll('tbody tr')[2]?.attributes('data-own')).toBe('true')

    getMyScoreboardEntry.mockResolvedValue(items[0]!)
    session.value!.user = { uuid: 'user-2' }
    await nextTick()
    await flushPromises()

    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]?.attributes('data-own')).toBe('true')
    expect(rows[2]?.attributes('data-own')).toBeUndefined()
    expect(getBoard).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('ignores a response that arrives after unmount', async () => {
    const pendingBoard = deferred<Board>()
    getBoard.mockReturnValue(pendingBoard.promise)
    const wrapper = mountPage()
    wrapper.unmount()

    pendingBoard.resolve(board)
    await flushPromises()
    expect(getScoreboard).not.toHaveBeenCalled()
  })

  it('uses the wide fluid content container with a local table scroll area', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.get('[data-slot="page-container"]').classes()).toContain('max-w-none')
    expect(wrapper.find('[data-slot="scoreboard-scroll"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

  async function mountMatrixPage() {
    const wrapper = mountPage()
    await flushPromises()
    // RF06: the matrix is opt-in from the ranking default.
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Matrix')!
      .trigger('click')
    await flushPromises()
    return wrapper
  }

describe('ScoreboardPage matrix view', () => {
  it('defaults to the canonical ranking on a wide viewport; the matrix loads on opt-in', async () => {
    setViewportWidth(1440)
    const wrapper = mountPage()
    await flushPromises()

    // RF06: the ranking is the entry view — the matrix loads only when asked.
    expect(getScoreboardMatrix).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Board ranking')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    expect(wrapper.find('[data-slot="scoreboard-scroll"]').exists()).toBe(true)

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Matrix')!
      .trigger('click')
    await flushPromises()

    expect(getScoreboardMatrix).toHaveBeenCalledWith('board-1', {
      limit: 50,
      offset: 0,
      columnLimit: 150,
      columnOffset: 0,
    })
    expect(wrapper.text()).toContain('Board matrix')
    expect(wrapper.get('[data-slot="matrix-module-group"]').text()).toBe('Web')
    // Compact default: the full title lives in the header tooltip.
    expect(wrapper.get('[data-slot="matrix-column"]').attributes('title')).toContain('Intro')
    expect(wrapper.findAll('[data-slot="matrix-cell"]')).toHaveLength(6)
    expect(wrapper.find('[data-slot="scoreboard-scroll"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('does not request the matrix on a narrow viewport until the reader opts in', async () => {
    setViewportWidth(390)
    const wrapper = mountPage()
    await flushPromises()

    expect(getScoreboardMatrix).not.toHaveBeenCalled()
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Matrix')!
      .trigger('click')
    await flushPromises()

    expect(getScoreboardMatrix).toHaveBeenCalledTimes(1)
    const region = wrapper.get('[data-slot="matrix-scroll"]')
    expect(region.attributes('role')).toBe('region')
    expect(region.attributes('tabindex')).toBe('0')
    expect(region.classes()).toContain('overflow-auto')
    wrapper.unmount()
  })

  it('switches to the matrix and back to the ranking without losing data', async () => {
    setViewportWidth(1440)
    const wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Matrix')!
      .trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(true)

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Ranking')!
      .trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    wrapper.unmount()
  })

  it('falls back to the real ranking when no task column is readable', async () => {
    setViewportWidth(1440)
    getScoreboardMatrix.mockResolvedValue({
      ...matrix,
      columns: [],
      columnsTotal: 0,
      items: matrix.items.map((row) => ({ ...row, cells: [], solvedCount: 0 })),
    })
    const wrapper = mountPage()
    await flushPromises()

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Matrix')!
      .trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-slot="matrix-fallback"]').text()).toContain('no tasks are readable')
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    // No module or task metadata is rendered without readable columns.
    expect(wrapper.find('[data-slot="matrix-module-group"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Intro')
    wrapper.unmount()
  })

  it('falls back to the ranking when the matrix denies participant eligibility', async () => {
    setViewportWidth(1440)
    getScoreboardMatrix.mockRejectedValue(apiError(403, 'BOARD_ACCESS_DENIED', 'Board access denied'))
    const wrapper = mountPage()
    await flushPromises()

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Matrix')!
      .trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-slot="matrix-fallback"]').text()).toContain(
      'matrix is not available for your account',
    )
    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the ranking reachable when the matrix request fails', async () => {
    setViewportWidth(1440)
    getScoreboardMatrix.mockRejectedValue(new NetworkError())
    const wrapper = await mountMatrixPage()
    await flushPromises()

    expect(wrapper.get('[data-slot="matrix-error"]').text()).toContain('Could not load the matrix')
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Ranking')!
      .trigger('click')
    await flushPromises()

    expect(wrapper.findAll('tbody tr')).toHaveLength(3)
    wrapper.unmount()
  })

  it('hides every score surface when the matrix reports a hidden rating', async () => {
    setViewportWidth(1440)
    getScoreboardMatrix.mockRejectedValue(apiError(403, 'RATING_HIDDEN', 'Rating hidden'))
    const wrapper = await mountMatrixPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Rating is hidden')
    expect(wrapper.text()).not.toContain('1500')
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the matrix and its canonical timestamp when an update fails', async () => {
    setViewportWidth(1440)
    const wrapper = await mountMatrixPage()
    await flushPromises()

    getScoreboardMatrix.mockRejectedValueOnce(new NetworkError())
    await wrapper.findAll('button').find((button) => button.text() === 'Update')!.trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-slot="matrix-stale"]').text()).toContain('Could not refresh the matrix')
    expect(wrapper.get('[data-slot="matrix-stale"]').text()).toContain('07 Dec 2026, 10:00 UTC')
    expect(wrapper.findAll('[data-slot="matrix-cell"]')).toHaveLength(6)
    wrapper.unmount()
  })

  it('searches matrix participants locally without renumbering places', async () => {
    setViewportWidth(1440)
    const wrapper = await mountMatrixPage()
    await flushPromises()

    await wrapper.get('input[type="search"]').setValue('null')

    const rows = wrapper.findAll('tbody tr')
    expect(rows).toHaveLength(1)
    expect(rows[0]?.findAll('td')[0]?.text()).toBe('1')
    expect(rows[0]?.text()).toContain('Null Pointer')
    expect(wrapper.get('[data-slot="matrix-search-status"]').text()).toBe('1 of 3 shown')
    wrapper.unmount()
  })

  it('reloads the matrix for a different account and drops the previous rows', async () => {
    setViewportWidth(1440)
    const wrapper = await mountMatrixPage()
    await flushPromises()
    expect(wrapper.text()).toContain('Kernel Panic')

    getScoreboardMatrix.mockResolvedValue({
      ...matrix,
      items: [
        {
          place: 1,
          subject: { type: 'USER', uuid: 'other', name: 'Other account' },
          score: 10,
          solvedCount: 0,
          cells: [],
        },
      ],
      total: 1,
    })
    session.value!.user = { uuid: 'user-2' }
    await nextTick()
    await flushPromises()

    expect(wrapper.text()).toContain('Other account')
    expect(wrapper.text()).not.toContain('Kernel Panic')
    // Helper opt-in + account-switch reload (the test's own click is folded
    // into mountMatrixPage).
    expect(getScoreboardMatrix).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('shows the sign-in state when the matrix request loses the session', async () => {
    setViewportWidth(1440)
    getScoreboardMatrix.mockRejectedValue(apiError(401, 'UNAUTHORIZED', 'Authentication required'))
    const wrapper = await mountMatrixPage()
    await flushPromises()

    expect(wrapper.text()).toContain('Sign in to see the scoreboard')
    expect(wrapper.find('[data-slot="matrix-scroll"]').exists()).toBe(false)
    expect(wrapper.find('tbody').exists()).toBe(false)
    expect(wrapper.findAll('button').some((button) => button.text() === 'Update')).toBe(false)
    wrapper.unmount()
  })
})

describe('ScoreboardPage sorting', () => {
  it('sorts the ranking locally and keeps the canonical places visible', async () => {
    const wrapper = mountPage()
    await flushPromises()

    const participant = wrapper.get('[data-slot="ranking-sort"][data-sort-key="participant"]')
    await participant.trigger('click')

    const rows = wrapper.findAll('tbody tr')
    expect(rows.map((row) => row.findAll('td')[1]?.text())).toEqual([
      'Kernel Panic',
      'Null Pointer',
      'Your team You',
    ])
    expect(rows.map((row) => row.findAll('td')[0]?.text())).toEqual(['1', '1', '3'])
    expect(wrapper.get('[data-slot="ranking-sort-note"]').text()).toContain(
      'Places stay as assigned by the server',
    )
    wrapper.unmount()
  })

  it('drops a task sort when the task column page changes', async () => {
    setViewportWidth(1440)
    getScoreboardMatrix.mockResolvedValue({ ...matrix, columnsTotal: 320 })
    const wrapper = await mountMatrixPage()

    await wrapper.get('[data-slot="matrix-sort"][data-sort-key="task:t-1"]').trigger('click')
    expect(wrapper.get('[data-slot="matrix-sort-note"]').text()).toContain('awarded points for “Intro”')

    getScoreboardMatrix.mockResolvedValue({
      ...matrix,
      columnOffset: 150,
      columnsTotal: 320,
      columns: [
        { taskUuid: 't-9', moduleUuid: 'm-3', moduleName: 'Pwn', category: 'Stack', title: 'Overflow', points: 500 },
      ],
      items: matrix.items.map((row) => ({ ...row, cells: [], solvedCount: 0 })),
    })
    await wrapper.findAll('button').find((button) => button.text() === 'Next tasks')!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-slot="matrix-sort-note"]').exists()).toBe(false)
    expect(wrapper.findAll('tbody tr').map((row) => row.findAll('td')[0]?.text())).toEqual([
      '1',
      '1',
      '3',
    ])
    wrapper.unmount()
  })
})
