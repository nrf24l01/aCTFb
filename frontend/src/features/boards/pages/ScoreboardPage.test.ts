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

function mountPage() {
  return mount(ScoreboardPage, {
    global: { stubs: { RouterLink: { props: ['to'], template: '<a><slot /></a>' } } },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  route.params.boardUuid = 'board-1'
  route.fullPath = '/boards/board-1/scoreboard'
  session.value!.status = 'authenticated'
  session.value!.user = { uuid: 'user-1' }
  getBoard.mockResolvedValue(board)
  getScoreboard.mockResolvedValue(scoreboard)
  getMyScoreboardEntry.mockResolvedValue(own)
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
    expect(wrapper.text()).toContain('Teams ranking')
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
    expect(wrapper.text()).toContain('Cannot reach the server')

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
