import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BoardsPage from '@/features/boards/pages/BoardsPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { readRecentModules, recordRecentModule } from '@/features/boards/recentModules'
import { ApiError, NetworkError } from '@/shared/api/errors'
import type { Board, BoardListItem, Module } from '@/shared/types/api'

interface SessionState {
  status: string
  user: { uuid: string; roles: string[] } | null
}

const router = vi.hoisted(() => ({ push: vi.fn() }))
const route = vi.hoisted(() => ({ query: {} as Record<string, string> }))
const session = vi.hoisted(() => ({ current: null as SessionState | null }))

vi.mock('vue-router', () => ({
  useRouter: () => router,
  useRoute: () => route,
}))

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: { listBoards: vi.fn(), getBoard: vi.fn(), getModule: vi.fn() },
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: session.current }),
}))

const listBoards = vi.mocked(boardsApi.listBoards)
const getBoard = vi.mocked(boardsApi.getBoard)
const getModule = vi.mocked(boardsApi.getModule)

const ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const RECENT_BOARD = '11111111-1111-4111-8111-111111111111'
const RECENT_MODULE = '33333333-3333-4333-8333-333333333333'

const joinedBoard: BoardListItem = {
  uuid: 'board-joined',
  slug: 'joined-slug',
  name: 'Joined board',
  moduleTypes: ['TASKS'],
  modulesCount: 4,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  status: 'ACTIVE',
  rating: { visibility: 'PUBLIC' },
  startsAt: '2026-12-07T09:00:00Z',
  endsAt: '2026-12-08T09:00:00Z',
  joined: true,
}

const publicBoard: BoardListItem = {
  uuid: 'board-public',
  slug: 'public-slug',
  name: 'Public board',
  moduleTypes: ['TASKS', 'PENTEST'],
  modulesCount: 6,
  participationMode: 'TEAM',
  registrationMode: 'INVITE_ONLY',
  status: 'SCHEDULED',
  rating: { visibility: 'HIDDEN' },
  startsAt: null,
  endsAt: null,
  joined: false,
}

function page(items: BoardListItem[], total = items.length, offset = 0) {
  return { items, limit: 50, offset, total }
}

const recentBoard: Board = {
  uuid: RECENT_BOARD,
  slug: 'recent-board',
  name: 'Recent board',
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

const recentModule: Module = {
  uuid: RECENT_MODULE,
  boardUuid: RECENT_BOARD,
  name: 'Web exploitation',
  type: 'TASKS',
  allowedTaskTypes: ['FLAG'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 1,
  description: '',
  preview: false,
  canParticipate: true,
}

async function mountPage() {
  const wrapper = mount(BoardsPage, {
    global: {
      stubs: {
        RouterLink: { props: ['to'], template: '<a :data-to="to"><slot /></a>' },
        JoinBoardDialog: {
          props: ['open'],
          template: '<div data-test="join-dialog" :data-open="String(open)" />',
        },
      },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  window.localStorage.clear()
  listBoards.mockReset()
  getBoard.mockReset()
  getModule.mockReset()
  router.push.mockReset()
  route.query = {}
  session.current = reactive({
    status: 'authenticated',
    user: { uuid: ACCOUNT, roles: ['user'] },
  })
  listBoards.mockResolvedValue(page([joinedBoard, publicBoard]))
})

describe('BoardsPage compact catalog', () => {
  it('puts actual memberships first in a distinct My boards section, preserving server order within groups', async () => {
    listBoards.mockResolvedValue(page([publicBoard, joinedBoard, { ...joinedBoard, uuid: 'joined-second', name: 'Second membership' }]))
    const wrapper = await mountPage()
    const sections = wrapper.findAll('[data-slot="board-section"]')
    expect(sections.map((section) => section.find('h2').text())).toEqual(['My boards', 'Available boards'])
    expect(sections[0]!.findAll('li').map((row) => row.text())).toEqual([
      expect.stringContaining('Joined board'), expect.stringContaining('Second membership'),
    ])
    expect(sections[1]!.text()).toContain('Public board')
    expect(sections[1]!.text()).not.toContain('Joined board')
    wrapper.unmount()
  })

  it('does not render a blank membership hero for a visitor or an account with no joined boards', async () => {
    listBoards.mockResolvedValue(page([publicBoard]))
    const wrapper = await mountPage()
    expect(wrapper.findAll('h2').map((heading) => heading.text())).toEqual(['Available boards'])
    wrapper.unmount()
  })

  it('lists every authorized board once with one row action', async () => {
    const wrapper = await mountPage()

    const rows = wrapper.findAll('[data-slot="board-catalog"] > li')
    expect(rows).toHaveLength(2)
    expect(wrapper.text()).toContain('Joined board')
    expect(wrapper.text()).toContain('Public board')
    expect(wrapper.text()).toContain('Open')
    expect(wrapper.text()).toContain('View')
    wrapper.unmount()
  })

  it('never duplicates a joined board that is also publicly discoverable', async () => {
    listBoards.mockResolvedValue(page([joinedBoard, joinedBoard, publicBoard]))
    const wrapper = await mountPage()

    expect(wrapper.findAll('[data-slot="board-catalog"] > li')).toHaveLength(2)
    expect(wrapper.findAll('a[data-to="/boards/board-joined"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it('drops the generic slug, raw enums and the universal refresh action', async () => {
    const wrapper = await mountPage()
    const text = wrapper.text()

    expect(text).not.toContain('joined-slug')
    expect(text).not.toContain('INVITE_ONLY')
    expect(text).not.toContain('TASKS')
    expect(wrapper.findAll('button').filter((button) => button.text() === 'Refresh')).toHaveLength(0)
    wrapper.unmount()
  })

  it('shows the account-created notice only when redirected with it', async () => {
    route.query = { notice: 'registered' }
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Account created')
    wrapper.unmount()
  })
})

describe('BoardsPage join flow', () => {
  it('opens the code-only join dialog from the header action', async () => {
    const wrapper = await mountPage()
    expect(wrapper.get('[data-test="join-dialog"]').attributes('data-open')).toBe('false')

    const join = wrapper.findAll('button').find((button) => button.text() === 'Join a board')
    expect(join).toBeDefined()
    await join!.trigger('click')

    expect(wrapper.get('[data-test="join-dialog"]').attributes('data-open')).toBe('true')
    wrapper.unmount()
  })

  it('sends an anonymous visitor to sign in instead of opening the dialog', async () => {
    session.current = reactive({ status: 'anonymous', user: null })
    listBoards.mockResolvedValue(page([]))
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Sign in to join')
    expect(wrapper.findAll('button').filter((button) => button.text() === 'Join a board')).toHaveLength(0)

    const signIn = wrapper.findAll('a').find((link) => link.text() === 'Sign in to join')
    expect(signIn).toBeDefined()
    wrapper.unmount()
  })
})

describe('BoardsPage pagination', () => {
  it('pages with the server total and stops when everything is loaded', async () => {
    listBoards
      .mockResolvedValueOnce(page([joinedBoard], 2, 0))
      .mockResolvedValueOnce(page([publicBoard], 2, 1))
    const wrapper = await mountPage()

    expect(listBoards).toHaveBeenLastCalledWith({ limit: 50, offset: 0 })
    const more = wrapper.findAll('button').find((button) => button.text() === 'Load more')
    expect(more).toBeDefined()
    await more!.trigger('click')
    await flushPromises()

    expect(listBoards).toHaveBeenLastCalledWith({ limit: 50, offset: 1 })
    expect(wrapper.findAll('[data-slot="board-catalog"] > li')).toHaveLength(2)
    expect(wrapper.findAll('button').filter((button) => button.text() === 'Load more')).toHaveLength(0)
    wrapper.unmount()
  })
})

describe('BoardsPage failures and stale scopes', () => {
  it('keeps the loaded rows when a later page fails and can retry it', async () => {
    listBoards.mockResolvedValueOnce(page([joinedBoard], 2, 0))
    const wrapper = await mountPage()

    listBoards.mockRejectedValueOnce(new Error('page failed'))
    const more = wrapper.findAll('button').find((button) => button.text() === 'Load more')
    await more!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Could not load more boards')
    expect(wrapper.findAll('[data-slot="board-catalog"] > li')).toHaveLength(1)

    listBoards.mockResolvedValueOnce(page([publicBoard], 2, 1))
    const retry = wrapper.findAll('button').find((button) => button.text() === 'Retry')
    await retry!.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[data-slot="board-catalog"] > li')).toHaveLength(2)
    wrapper.unmount()
  })

  it('reports a real load failure and retries on request', async () => {
    listBoards.mockRejectedValueOnce(new Error('network down'))
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Could not load boards')

    listBoards.mockResolvedValueOnce(page([joinedBoard]))
    const retry = wrapper.findAll('button').find((button) => button.text() === 'Retry')
    expect(retry).toBeDefined()
    await retry!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Joined board')
    wrapper.unmount()
  })

  it('clears the previous account rows and ignores its late response', async () => {
    let resolveFirst: (value: ReturnType<typeof page>) => void = () => {}
    listBoards.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFirst = resolve
      }),
    )
    const wrapper = await mountPage()

    // The account changes while the first request is still in flight.
    const state = session.current!
    state.status = 'anonymous'
    state.user = null
    listBoards.mockResolvedValueOnce(page([publicBoard]))
    await flushPromises()

    expect(wrapper.text()).toContain('Public board')
    expect(wrapper.text()).not.toContain('Joined board')

    // The late private-account response must not come back into view.
    resolveFirst(page([joinedBoard]))
    await flushPromises()

    expect(wrapper.text()).not.toContain('Joined board')
    expect(wrapper.text()).toContain('Public board')
    wrapper.unmount()
  })
})

describe('BoardsPage continue working', () => {
  const denied = () =>
    new ApiError(403, {
      code: 'BOARD_ACCESS_DENIED',
      message: 'No access',
      path: '/api/v2/boards',
      timestamp: '2026-12-08T09:00:00Z',
      traceId: 'trace-denied',
    })

  it('shows one compact link to the server-validated module without a task query', async () => {
    recordRecentModule({ accountUuid: ACCOUNT, boardUuid: RECENT_BOARD, moduleUuid: RECENT_MODULE })
    listBoards.mockResolvedValue(page([recentBoard, publicBoard]))
    getBoard.mockResolvedValue(recentBoard)
    getModule.mockResolvedValue(recentModule)

    const wrapper = await mountPage()

    const links = wrapper.findAll('[data-slot="continue-module"]')
    expect(links).toHaveLength(1)
    expect(links[0]!.text()).toContain('Continue working')
    expect(links[0]!.text()).toContain('Web exploitation')
    expect(links[0]!.attributes('data-to')).toBe(`/boards/${RECENT_BOARD}/modules/${RECENT_MODULE}`)
    expect(links[0]!.attributes('data-to')).not.toContain('?')
    expect(getBoard).toHaveBeenCalledWith(RECENT_BOARD)
    expect(getModule).toHaveBeenCalledWith(RECENT_BOARD, RECENT_MODULE)
    wrapper.unmount()
  })

  it('renders no resume row and no empty hero without stored history', async () => {
    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="continue-module"]').exists()).toBe(false)
    expect(getBoard).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('drops a revoked hint instead of showing an unauthorized module', async () => {
    recordRecentModule({ accountUuid: ACCOUNT, boardUuid: RECENT_BOARD, moduleUuid: RECENT_MODULE })
    getBoard.mockRejectedValue(denied())

    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="continue-module"]').exists()).toBe(false)
    expect(readRecentModules(ACCOUNT)).toEqual([])
    wrapper.unmount()
  })

  it('hides the link but keeps the hint when validation is temporarily unavailable', async () => {
    recordRecentModule({ accountUuid: ACCOUNT, boardUuid: RECENT_BOARD, moduleUuid: RECENT_MODULE })
    getBoard.mockRejectedValue(new NetworkError())

    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="continue-module"]').exists()).toBe(false)
    expect(readRecentModules(ACCOUNT)).toHaveLength(1)
    wrapper.unmount()
  })

  it('never shows another account stored hint', async () => {
    recordRecentModule({
      accountUuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      boardUuid: RECENT_BOARD,
      moduleUuid: RECENT_MODULE,
    })

    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="continue-module"]').exists()).toBe(false)
    expect(getBoard).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
