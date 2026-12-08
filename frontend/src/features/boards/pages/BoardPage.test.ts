import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BoardPage from '@/features/boards/pages/BoardPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { readRecentModules, recordRecentModule } from '@/features/boards/recentModules'
import { ApiError } from '@/shared/api/errors'
import type { Board, BoardMe, BoardPermissionsResponse, Module, ModuleListItem } from '@/shared/types/api'

interface SessionState {
  status: string
  user: { uuid: string; roles: string[] } | null
}

const route = vi.hoisted(() => ({
  current: { params: { boardUuid: 'board-1' }, fullPath: '/boards/board-1' },
}))
const session = vi.hoisted(() => ({ current: null as SessionState | null }))

vi.mock('vue-router', () => ({
  useRoute: () => route.current,
}))

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getBoard: vi.fn(),
    getBoardMe: vi.fn(),
    getModule: vi.fn(),
    listModules: vi.fn(),
    getMyPermissions: vi.fn(),
    leaveBoard: vi.fn(),
  },
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: session.current }),
}))

const getBoard = vi.mocked(boardsApi.getBoard)
const getBoardMe = vi.mocked(boardsApi.getBoardMe)
const getModule = vi.mocked(boardsApi.getModule)
const listModules = vi.mocked(boardsApi.listModules)
const getMyPermissions = vi.mocked(boardsApi.getMyPermissions)
const leaveBoard = vi.mocked(boardsApi.leaveBoard)

const ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const RECENT_BOARD = '11111111-1111-4111-8111-111111111111'
const OTHER_BOARD = '22222222-2222-4222-8222-222222222222'
const RECENT_MODULE = '33333333-3333-4333-8333-333333333333'

function denied(): ApiError {
  return new ApiError(403, {
    code: 'BOARD_ACCESS_DENIED',
    message: 'This board requires an invitation',
    path: '/api/v2/boards/board-1',
    timestamp: '2026-12-07T09:00:00Z',
    traceId: 'trace-denied',
  })
}

const board: Board = {
  uuid: 'board-1',
  slug: 'demo-board',
  name: 'Demo board',
  moduleTypes: ['TASKS'],
  modulesCount: 0,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  status: 'ACTIVE',
  rating: { visibility: 'PUBLIC' },
  joined: true,
  description: '**bold** board',
  visibility: 'PUBLIC',
  preview: false,
  canParticipate: true,
}

const me: BoardMe = {
  joined: true,
  joinedAt: '2026-11-26T09:00:00Z',
  participationMode: 'INDIVIDUAL',
  audiences: [],
  score: 0,
  place: null,
}

const permissions: BoardPermissionsResponse = {
  boardUuid: 'board-1',
  roles: [],
  permissions: ['board.read'],
  modules: [],
}

const firstModule: ModuleListItem = {
  uuid: 'module-a',
  boardUuid: 'board-1',
  name: 'Alpha module',
  type: 'TASKS',
  allowedTaskTypes: ['FLAG'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 1,
}

const secondModule: ModuleListItem = {
  uuid: 'module-b',
  boardUuid: 'board-1',
  name: 'Beta module',
  type: 'TASKS',
  allowedTaskTypes: ['FLAG'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 2,
}

const recentBoard: Board = {
  uuid: RECENT_BOARD,
  slug: 'recent-board',
  name: 'Recent board',
  moduleTypes: ['TASKS'],
  modulesCount: 1,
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
  const wrapper = mount(BoardPage, {
    attachTo: document.body,
    global: {
      stubs: {
        RouterLink: { props: ['to'], template: '<a :data-to="to"><slot /></a>' },
        TeamPanel: {
          props: ['boardUuid'],
          template: '<section aria-labelledby="team-heading"><h2 id="team-heading">Team</h2></section>',
        },
      },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  window.localStorage.clear()
  getBoard.mockReset()
  getBoardMe.mockReset()
  getModule.mockReset()
  listModules.mockReset()
  getMyPermissions.mockReset()
  leaveBoard.mockReset()
  route.current = reactive({ params: { boardUuid: 'board-1' }, fullPath: '/boards/board-1' })
  session.current = reactive({
    status: 'authenticated',
    user: { uuid: ACCOUNT, roles: ['user'] },
  })
  getBoard.mockResolvedValue(board)
  getBoardMe.mockResolvedValue(me)
  listModules.mockResolvedValue({ items: [] as ModuleListItem[], limit: 100, offset: 0, total: 0 })
  getMyPermissions.mockResolvedValue(permissions)
})

describe('BoardPage description rendering', () => {
  it('renders the stored description as safe Markdown in the header', async () => {
    getBoard.mockResolvedValue({
      ...board,
      description: '**bold** and\n\n```python\ndef f():\n  return 1\n```',
    })
    const wrapper = await mountPage()

    expect(wrapper.find('.markdown-body').exists()).toBe(true)
    expect(wrapper.find('strong').exists()).toBe(true)
    expect(wrapper.find('.hljs-keyword').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('**bold**')
    expect(wrapper.text()).not.toContain('```')
    wrapper.unmount()
  })

  it('escapes raw HTML in the description instead of rendering it', async () => {
    getBoard.mockResolvedValue({ ...board, description: '<script>alert(1)</script>' })
    const wrapper = await mountPage()

    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.text()).toContain('<script>alert(1)</script>')
    wrapper.unmount()
  })
})

describe('BoardPage module selector', () => {
  it('keeps the server module order in the dominant module list', async () => {
    listModules.mockResolvedValue({
      items: [secondModule, firstModule],
      limit: 100,
      offset: 0,
      total: 2,
    })
    const wrapper = await mountPage()

    const cards = wrapper.get('[data-slot="board-modules"]')
    const text = cards.text()

    expect(cards.findAll('a')).toHaveLength(2)
    expect(text.indexOf(secondModule.name)).toBeLessThan(text.indexOf(firstModule.name))
    wrapper.unmount()
  })

  it('drops the generic slug, unscheduled boilerplate, raw enums and the refresh action', async () => {
    getBoard.mockResolvedValue({ ...board, description: '', startsAt: null, endsAt: null })
    const wrapper = await mountPage()
    const text = wrapper.text()

    expect(text).not.toContain('demo-board')
    expect(text).not.toContain('No schedule set')
    expect(text).not.toContain('INDIVIDUAL')
    expect(wrapper.findAll('button').filter((button) => button.text() === 'Refresh')).toHaveLength(0)
    wrapper.unmount()
  })

  it('keeps the standing inline instead of a dashboard rail', async () => {
    const wrapper = await mountPage()

    const standing = wrapper.get('[data-slot="board-standing"]')
    expect(standing.text()).toContain('Joined 26 Nov 2026, 09:00 UTC')
    expect(standing.text()).toContain('0 points')
    expect(wrapper.find('[data-slot="workspace-aside"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders the lifecycle pill and schedule only when the server publishes them', async () => {
    getBoard.mockResolvedValue({
      ...board,
      status: 'SCHEDULED',
      startsAt: '2026-12-07T09:00:00Z',
      endsAt: null,
    })
    const wrapper = await mountPage()
    const meta = wrapper.get('[data-slot="board-meta"]')

    expect(meta.text()).toContain('Scheduled')
    expect(meta.text()).toContain('Starts 07 Dec 2026, 09:00 UTC')
    wrapper.unmount()
  })
})

describe('BoardPage task progress summary', () => {
  it('reads the server aggregate instead of summing the visible module cards', async () => {
    getBoardMe.mockResolvedValue({
      ...me,
      taskProgress: { solvedTasks: 42, totalTasks: 150 },
    })
    listModules.mockResolvedValue({
      items: [
        { ...firstModule, taskProgress: { solvedTasks: 1, totalTasks: 2 } },
        { ...secondModule, taskProgress: { solvedTasks: 2, totalTasks: 2 } },
      ],
      limit: 100,
      offset: 0,
      total: 2,
    })
    const wrapper = await mountPage()

    const summary = wrapper.get('[data-slot="board-task-progress"]')
    expect(summary.text()).toContain('Task progress')
    expect(summary.text()).toContain('42/150 solved')
    expect(summary.text()).not.toContain('3/4 solved')
    expect(summary.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('42')
    expect(summary.get('[role="progressbar"]').attributes('aria-valuemax')).toBe('150')
    wrapper.unmount()
  })

  it('omits the summary when the server publishes no own aggregate', async () => {
    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="board-task-progress"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('does not expose own progress in a staff preview read', async () => {
    getBoardMe.mockResolvedValue({
      ...me,
      joined: false,
      preview: true,
      taskProgress: { solvedTasks: 42, totalTasks: 150 },
    })
    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="board-task-progress"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('BoardPage module pagination', () => {
  it('loads modules beyond the first 100 with the server total', async () => {
    const firstItems = Array.from({ length: 100 }, (_, index) => ({
      ...firstModule,
      uuid: `module-${index}`,
      name: `Module ${index}`,
      order: index,
    }))
    const secondItems = Array.from({ length: 20 }, (_, index) => ({
      ...firstModule,
      uuid: `module-${index + 100}`,
      name: `Module ${index + 100}`,
      order: index + 100,
    }))
    listModules
      .mockResolvedValueOnce({ items: firstItems, limit: 100, offset: 0, total: 120 })
      .mockResolvedValueOnce({ items: secondItems, limit: 100, offset: 100, total: 120 })

    const wrapper = await mountPage()
    expect(wrapper.get('[data-slot="board-modules"]').findAll('a')).toHaveLength(100)

    const loadMore = wrapper.findAll('button').find((button) => button.text() === 'Load more')
    expect(loadMore).toBeDefined()
    await loadMore!.trigger('click')
    await flushPromises()

    expect(listModules).toHaveBeenLastCalledWith('board-1', { limit: 100, offset: 100 })
    expect(wrapper.get('[data-slot="board-modules"]').findAll('a')).toHaveLength(120)
    expect(wrapper.findAll('button').find((button) => button.text() === 'Load more')).toBeUndefined()
    wrapper.unmount()
  })
})

describe('BoardPage access states', () => {
  it('keeps the denied branch code-only and never offers a link join', async () => {
    getBoard.mockRejectedValue(denied())
    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('This board requires access')
    const join = wrapper.findAll('button').find((button) => button.text() === 'Join this board')
    expect(join).toBeDefined()
    expect(wrapper.text()).toContain('Browsing this page never joins you')
    wrapper.unmount()
  })

  it('sends an anonymous visitor to sign in from a private board', async () => {
    session.current = reactive({ status: 'anonymous', user: null })
    getBoard.mockRejectedValue(denied())
    const wrapper = await mountPage()

    expect(wrapper.findAll('a').some((link) => link.text() === 'Sign in to join')).toBe(true)
    wrapper.unmount()
  })

  it('keeps the staff links behind the scoped permissions', async () => {
    getMyPermissions.mockResolvedValue({
      ...permissions,
      permissions: ['board.read', 'board.update', 'board.staff.manage'],
      roles: ['board_owner'],
    })
    const wrapper = await mountPage()

    const links = wrapper.findAll('a').map((link) => link.text())
    expect(links).toContain('Manage board')
    expect(links).toContain('Staff & access')
    wrapper.unmount()
  })

  it('hides the staff links for a plain participant', async () => {
    const wrapper = await mountPage()

    const links = wrapper.findAll('a').map((link) => link.text())
    expect(links).not.toContain('Manage board')
    expect(links).not.toContain('Staff & access')
    wrapper.unmount()
  })
})

describe('BoardPage membership lifecycle', () => {
  it('confirms before leaving the board', async () => {
    leaveBoard.mockResolvedValue(undefined)
    const wrapper = await mountPage()

    expect(wrapper.find('#board-actions-heading').exists()).toBe(false)
    expect(wrapper.findAll('button').some((button) => button.text() === 'Leave board')).toBe(false)
    const trigger = wrapper.find('button[aria-label="Board actions"]')
    expect(trigger.exists()).toBe(true)
    await trigger.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const leaveAction = Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'))
      .find((item) => item.textContent?.trim() === 'Leave board')
    expect(leaveAction).toBeDefined()
    leaveAction!.click()
    await flushPromises()

    // The dialog content is teleported, so the confirm control is read from the
    // real document instead of the wrapper subtree.
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog).not.toBeNull()
    const confirm = Array.from(dialog!.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Leave board',
    )
    expect(confirm).toBeDefined()
    confirm!.click()
    await flushPromises()

    expect(leaveBoard).toHaveBeenCalledWith('board-1')
    wrapper.unmount()
  })

  it('offers the code-only join action for an unjoined but open board', async () => {
    getBoardMe.mockResolvedValue({ ...me, joined: false })
    getBoard.mockResolvedValue({ ...board, joined: false })
    const wrapper = await mountPage()

    const join = wrapper.findAll('button').find((button) => button.text() === 'Join this board')
    expect(join).toBeDefined()
    expect(wrapper.text()).toContain('Join this board to see its modules.')
    expect(wrapper.findAll('button').some((button) => button.text() === 'Leave board')).toBe(false)
    wrapper.unmount()
  })

  it('mounts the team panel behind the team section anchor', async () => {
    getBoard.mockResolvedValue({ ...board, participationMode: 'TEAM' })
    getBoardMe.mockResolvedValue({ ...me, participationMode: 'TEAM' })
    const wrapper = await mountPage()

    const team = wrapper.get('#team')
    expect(team.text()).toContain('Team')
    wrapper.unmount()
  })
})

describe('BoardPage stale scopes', () => {
  it('clears the previous board while the next route resolves', async () => {
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Demo board')

    getBoard.mockImplementationOnce(() => new Promise(() => {}))
    route.current.params.boardUuid = 'board-2'
    await flushPromises()

    expect(wrapper.text()).not.toContain('Demo board')
    expect(wrapper.find('[data-slot="board-modules"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores a late response from the previous board', async () => {
    let resolveFirst: (value: Board) => void = () => {}
    getBoard.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFirst = resolve
      }),
    )
    const wrapper = await mountPage()

    getBoard.mockResolvedValue({ ...board, uuid: 'board-2', name: 'Beta board' })
    route.current.params.boardUuid = 'board-2'
    await flushPromises()
    expect(wrapper.text()).toContain('Beta board')

    resolveFirst(board)
    await flushPromises()

    expect(wrapper.text()).not.toContain('Demo board')
    expect(wrapper.text()).toContain('Beta board')
    wrapper.unmount()
  })

  it('clears own private board data when the account changes', async () => {
    listModules.mockResolvedValue({ items: [firstModule], limit: 100, offset: 0, total: 1 })
    const wrapper = await mountPage()
    expect(wrapper.text()).toContain('Alpha module')
    expect(wrapper.text()).toContain('Joined 26 Nov 2026')

    const state = session.current!
    state.status = 'anonymous'
    state.user = null
    await flushPromises()

    expect(wrapper.text()).not.toContain('Alpha module')
    expect(wrapper.text()).not.toContain('Joined 26 Nov 2026')
    wrapper.unmount()
  })
})

describe('BoardPage contextual continue', () => {
  it('offers a one-click resume for the validated module of this board only', async () => {
    route.current.params.boardUuid = RECENT_BOARD
    recordRecentModule({ accountUuid: ACCOUNT, boardUuid: RECENT_BOARD, moduleUuid: RECENT_MODULE })
    getBoard.mockResolvedValue(recentBoard)
    getModule.mockResolvedValue(recentModule)

    const wrapper = await mountPage()

    const links = wrapper.findAll('[data-slot="continue-module"]')
    expect(links).toHaveLength(1)
    expect(links[0]!.text()).toContain('Continue Web exploitation')
    expect(links[0]!.attributes('data-to')).toBe(`/boards/${RECENT_BOARD}/modules/${RECENT_MODULE}`)
    expect(links[0]!.attributes('data-to')).not.toContain('?')
    wrapper.unmount()
  })

  it('ignores a stored hint that belongs to another board', async () => {
    route.current.params.boardUuid = RECENT_BOARD
    recordRecentModule({ accountUuid: ACCOUNT, boardUuid: OTHER_BOARD, moduleUuid: RECENT_MODULE })
    getBoard.mockResolvedValue(recentBoard)

    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="continue-module"]').exists()).toBe(false)
    expect(getModule).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('clears the hint when the stored module was revoked', async () => {
    route.current.params.boardUuid = RECENT_BOARD
    recordRecentModule({ accountUuid: ACCOUNT, boardUuid: RECENT_BOARD, moduleUuid: RECENT_MODULE })
    getBoard.mockResolvedValue(recentBoard)
    getModule.mockRejectedValue(new ApiError(403, {
      code: 'MODULE_ACCESS_DENIED',
      message: 'No access',
      path: '/api/v2/boards',
      timestamp: '2026-12-08T09:00:00Z',
      traceId: 'trace-denied',
    }))

    const wrapper = await mountPage()

    expect(wrapper.find('[data-slot="continue-module"]').exists()).toBe(false)
    expect(readRecentModules(ACCOUNT)).toEqual([])
    wrapper.unmount()
  })
})
