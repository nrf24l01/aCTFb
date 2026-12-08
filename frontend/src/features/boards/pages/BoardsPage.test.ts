import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BoardsPage from '@/features/boards/pages/BoardsPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import type { BoardListItem } from '@/shared/types/api'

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
  boardsApi: { listBoards: vi.fn() },
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: session.current }),
}))

const listBoards = vi.mocked(boardsApi.listBoards)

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
  listBoards.mockReset()
  router.push.mockReset()
  route.query = {}
  session.current = reactive({
    status: 'authenticated',
    user: { uuid: 'user-a', roles: ['user'] },
  })
  listBoards.mockResolvedValue(page([joinedBoard, publicBoard]))
})

describe('BoardsPage compact catalog', () => {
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
