import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminBoardEditorPage from '@/features/admin/pages/AdminBoardEditorPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { accessApi } from '@/features/access/api'
import type { AdminBoard, BoardPermissionsResponse, PermissionCode } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'

const sessionState = vi.hoisted(() => ({
  user: { uuid: 'admin', roles: ['admin'] } as { uuid: string; roles: string[] } | null,
}))

const routerState = vi.hoisted(() => ({
  route: { params: {} as Record<string, string | undefined>, query: {} as Record<string, string> },
  replace: vi.fn(),
  push: vi.fn(),
  leaveGuards: [] as Array<(to: { fullPath: string }) => unknown>,
  updateGuards: [] as Array<
    (to: { fullPath: string; params: Record<string, string> }, from: { params: Record<string, string> }) => unknown
  >,
}))

vi.mock('vue-router', () => ({
  useRoute: () => routerState.route,
  useRouter: () => ({ replace: routerState.replace, push: routerState.push }),
  onBeforeRouteLeave: (guard: (to: { fullPath: string }) => unknown) => {
    routerState.leaveGuards.push(guard)
  },
  onBeforeRouteUpdate: (
    guard: (
      to: { fullPath: string; params: Record<string, string> },
      from: { params: Record<string, string> },
    ) => unknown,
  ) => {
    routerState.updateGuards.push(guard)
  },
}))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: sessionState }),
}))

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getAdminBoard: vi.fn(),
    getMyPermissions: vi.fn(),
    createBoard: vi.fn(),
    updateBoard: vi.fn(),
  },
}))

vi.mock('@/features/access/api', () => ({
  accessApi: { listGroups: vi.fn() },
}))

const getAdminBoard = vi.mocked(boardsApi.getAdminBoard)
const getMyPermissions = vi.mocked(boardsApi.getMyPermissions)
const createBoard = vi.mocked(boardsApi.createBoard)
const updateBoard = vi.mocked(boardsApi.updateBoard)
const listGroups = vi.mocked(accessApi.listGroups)

const board: AdminBoard = {
  uuid: boardUuid,
  slug: 'studio-board',
  name: 'Studio board',
  description: 'Existing description',
  moduleTypes: [],
  modulesCount: 1,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  visibility: 'PUBLIC',
  accessMode: 'PUBLIC',
  status: 'DRAFT',
  rating: { visibility: 'PUBLIC' },
  joined: false,
  teamSettings: null,
  accessGroupUuids: [],
  canParticipate: false,
}

const editorPermissions: BoardPermissionsResponse = {
  boardUuid,
  roles: ['board_editor'],
  permissions: ['board.read', 'board.update'] as PermissionCode[],
  modules: [],
}

function mountPage() {
  return mount(AdminBoardEditorPage, {
    attachTo: document.body,
    global: {
      stubs: {
        RouterLink: { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' },
      },
    },
  })
}

async function mountLoaded() {
  const wrapper = mountPage()
  await flushPromises()
  await vi.waitFor(() => {
    expect(wrapper.text()).not.toContain('Loading')
  }, { timeout: 5_000, interval: 20 })
  return wrapper
}

function field<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector(selector) as T | null
  expect(element, `missing ${selector}`).not.toBeNull()
  return element!
}

async function setValue(selector: string, value: string) {
  const element = field<HTMLInputElement>(selector)
  element.value = value
  element.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}

async function submitForm() {
  document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
  await flushPromises()
}

function buttonByText(text: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === text,
  )
}

beforeEach(() => {
  sessionState.user = { uuid: 'admin', roles: ['admin'] }
  routerState.route.params = { boardUuid }
  routerState.route.query = {}
  routerState.replace.mockReset()
  routerState.push.mockReset()
  routerState.leaveGuards = []
  routerState.updateGuards = []
  getAdminBoard.mockReset()
  getMyPermissions.mockReset()
  createBoard.mockReset()
  updateBoard.mockReset()
  listGroups.mockReset()

  getAdminBoard.mockResolvedValue(board)
  getMyPermissions.mockResolvedValue(editorPermissions)
  updateBoard.mockResolvedValue(board)
  createBoard.mockResolvedValue({ ...board, uuid: '22222222-2222-4222-8222-222222222222' })
  listGroups.mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminBoardEditorPage loading', () => {
  it('loads the real board and live scoped permissions for the route', async () => {
    const wrapper = await mountLoaded()

    expect(getAdminBoard).toHaveBeenCalledWith(boardUuid)
    expect(getMyPermissions).toHaveBeenCalledWith(boardUuid)
    expect(field<HTMLInputElement>('#board-name').value).toBe('Studio board')
    expect(document.body.textContent).toContain('Studio board · studio-board')
    wrapper.unmount()
  })

  it('denies the page when the scoped board.update grant is missing', async () => {
    getMyPermissions.mockResolvedValue({ boardUuid, roles: [], permissions: [], modules: [] })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('No board settings access')
    expect(document.querySelector('#board-name')).toBeNull()
    wrapper.unmount()
  })

  it('never infers write access from missing permission metadata', async () => {
    getMyPermissions.mockRejectedValue(new Error('permissions unavailable'))
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('Could not load board settings')
    expect(document.querySelector('#board-name')).toBeNull()
    wrapper.unmount()
  })
})

describe('AdminBoardEditorPage authoring', () => {
  it('saves the shared payload and keeps the draft after a failure', async () => {
    updateBoard.mockRejectedValueOnce(new Error('server refused'))
    const wrapper = await mountLoaded()

    await setValue('#board-name', 'Renamed board')
    await submitForm()

    expect(updateBoard).toHaveBeenCalledTimes(1)
    const [uuid, body] = updateBoard.mock.calls[0]
    expect(uuid).toBe(boardUuid)
    expect(body).toMatchObject({
      slug: 'studio-board',
      name: 'Renamed board',
      participationMode: 'INDIVIDUAL',
      accessMode: 'PUBLIC',
      visibility: 'PUBLIC',
      registrationMode: 'OPEN',
    })

    expect(document.body.textContent).toContain('Could not save board')
    expect(field<HTMLInputElement>('#board-name').value).toBe('Renamed board')
    wrapper.unmount()
  })

  it('does not auto-save: nothing is written before an explicit submit', async () => {
    const wrapper = await mountLoaded()

    await setValue('#board-name', 'Unsaved rename')
    await flushPromises()

    expect(updateBoard).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('reports a successful save without leaving the page', async () => {
    const wrapper = await mountLoaded()

    await setValue('#board-name', 'Renamed board')
    await submitForm()

    expect(updateBoard).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toContain('Changes saved')
    expect(routerState.replace).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('asks before converting a live access-group gate, then writes the acknowledged mode', async () => {
    getAdminBoard.mockResolvedValue({
      ...board,
      accessMode: 'LEGACY',
      visibility: 'PRIVATE',
      registrationMode: 'INVITE_ONLY',
      accessGroupUuids: ['99999999-9999-4999-8999-999999999999'],
    })
    const wrapper = await mountLoaded()

    const publicRadio = document.querySelector('input[name="board-access-mode"][value="PUBLIC"]') as HTMLInputElement
    publicRadio.click()
    await flushPromises()
    await submitForm()

    expect(updateBoard).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Change board access?')

    buttonByText('Change access')!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(updateBoard).toHaveBeenCalledTimes(1)
    expect(updateBoard.mock.calls[0][1]).toMatchObject({ accessMode: 'PUBLIC', visibility: 'PUBLIC' })
    wrapper.unmount()
  })

  it('focuses the first rejected field instead of writing it', async () => {
    const wrapper = await mountLoaded()

    await setValue('#board-name', '')
    await submitForm()

    expect(updateBoard).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Name must be')
    expect(document.activeElement?.id).toBe('board-name')
    wrapper.unmount()
  })
})

describe('AdminBoardEditorPage create route', () => {
  beforeEach(() => {
    routerState.route.params = {}
  })

  it('keeps board creation a global-admin action', async () => {
    sessionState.user = { uuid: 'owner', roles: [] }
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('Administrator access required')
    expect(document.querySelector('#board-name')).toBeNull()
    expect(getAdminBoard).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('creates the board and continues on the real settings route', async () => {
    const wrapper = await mountLoaded()

    expect(getAdminBoard).not.toHaveBeenCalled()
    await setValue('#board-name', 'New board')
    await submitForm()

    expect(createBoard).toHaveBeenCalledTimes(1)
    const body = createBoard.mock.calls[0][0]
    expect(body).toMatchObject({ name: 'New board', slug: 'new-board', accessMode: 'PUBLIC' })
    expect(routerState.replace).toHaveBeenCalledWith(
      '/admin/boards/22222222-2222-4222-8222-222222222222/settings',
    )
    wrapper.unmount()
  })
})

describe('AdminBoardEditorPage dirty guard', () => {
  it('blocks a route change while dirty and leaves only after one confirmation', async () => {
    const wrapper = await mountLoaded()

    expect(routerState.leaveGuards).toHaveLength(1)
    const guard = routerState.leaveGuards[0]
    expect(guard({ fullPath: `/admin/boards/${boardUuid}?section=settings` })).toBe(true)

    await setValue('#board-name', 'Unsaved rename')
    expect(guard({ fullPath: `/admin/boards/${boardUuid}?section=settings` })).toBe(false)
    await flushPromises()
    expect(document.body.textContent).toContain('Discard board changes?')
    expect(routerState.push).not.toHaveBeenCalled()

    buttonByText('Discard changes')!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(routerState.push).toHaveBeenCalledWith(`/admin/boards/${boardUuid}?section=settings`)
    wrapper.unmount()
  })

  it('blocks a same-record board switch while dirty instead of reloading the draft', async () => {
    const wrapper = await mountLoaded()
    expect(routerState.updateGuards).toHaveLength(1)
    const update = routerState.updateGuards[0]

    const otherBoardUuid = '22222222-2222-4222-8222-222222222222'
    const from = { params: { boardUuid } }
    const to = { fullPath: `/admin/boards/${otherBoardUuid}/settings`, params: { boardUuid: otherBoardUuid } }

    expect(update(to, from)).toBe(true)

    await setValue('#board-name', 'Unsaved rename')
    const loadsBefore = getAdminBoard.mock.calls.length
    expect(update(to, from)).toBe(false)
    await flushPromises()

    expect(document.body.textContent).toContain('Discard board changes?')
    expect(getAdminBoard.mock.calls.length).toBe(loadsBefore)
    expect(field<HTMLInputElement>('#board-name').value).toBe('Unsaved rename')
    wrapper.unmount()
  })

  it('does not guard a query-only change on the same board', async () => {
    const wrapper = await mountLoaded()
    const update = routerState.updateGuards[0]

    await setValue('#board-name', 'Unsaved rename')
    const from = { params: { boardUuid } }
    const to = { fullPath: `/admin/boards/${boardUuid}/settings?panel=advanced`, params: { boardUuid } }

    expect(update(to, from)).toBe(true)
    expect(document.body.textContent).not.toContain('Discard board changes?')
    wrapper.unmount()
  })

  it('ignores a load that resolves after the page is unmounted', async () => {
    let resolveBoard: ((value: typeof board) => void) | null = null
    getAdminBoard.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBoard = resolve
        }),
    )
    const wrapper = mountPage()
    await flushPromises()

    wrapper.unmount()
    resolveBoard!(board)
    await flushPromises()

    expect(document.body.textContent).not.toContain('Discard board changes?')
    expect(document.querySelector('#board-name')).toBeNull()
  })
})
