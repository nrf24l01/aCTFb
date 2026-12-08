import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminModuleEditorPage from '@/features/admin/pages/AdminModuleEditorPage.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { audiencesApi } from '@/features/audiences/api'
import type { AdminModule, BoardPermissionsResponse, PermissionCode } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'
const moduleUuid = '33333333-3333-4333-8333-333333333333'
const otherModuleUuid = '44444444-4444-4444-8444-444444444444'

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

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: {
    getAdminBoard: vi.fn(),
    getMyPermissions: vi.fn(),
    listAdminModules: vi.fn(),
    createModule: vi.fn(),
    updateModule: vi.fn(),
  },
}))

vi.mock('@/features/audiences/api', () => ({
  audiencesApi: { adminList: vi.fn() },
}))

const getAdminBoard = vi.mocked(boardsApi.getAdminBoard)
const getMyPermissions = vi.mocked(boardsApi.getMyPermissions)
const listAdminModules = vi.mocked(boardsApi.listAdminModules)
const createModule = vi.mocked(boardsApi.createModule)
const updateModule = vi.mocked(boardsApi.updateModule)
const adminList = vi.mocked(audiencesApi.adminList)

const board = {
  uuid: boardUuid,
  slug: 'studio-board',
  name: 'Studio board',
  description: '',
  moduleTypes: [],
  modulesCount: 2,
  participationMode: 'INDIVIDUAL' as const,
  registrationMode: 'OPEN' as const,
  visibility: 'PUBLIC' as const,
  accessMode: 'PUBLIC' as const,
  status: 'DRAFT' as const,
  rating: { visibility: 'PUBLIC' as const },
  joined: false,
  teamSettings: null,
  accessGroupUuids: [],
  canParticipate: false,
}

function moduleFixture(overrides: Partial<AdminModule> = {}): AdminModule {
  return {
    uuid: moduleUuid,
    boardUuid,
    name: 'Workspace FLAG',
    type: 'TASKS',
    allowedTaskTypes: ['FLAG'],
    status: 'ACTIVE',
    audienceUuids: [],
    order: 0,
    description: 'Flag tasks',
    enabled: true,
    taskInstanceSettings: null,
    ...overrides,
  }
}

const editorPermissions: BoardPermissionsResponse = {
  boardUuid,
  roles: ['board_editor'],
  permissions: ['board.read', 'module.create', 'module.update'] as PermissionCode[],
  modules: [],
}

const moduleScopedPermissions: BoardPermissionsResponse = {
  boardUuid,
  roles: [],
  permissions: ['board.read'] as PermissionCode[],
  modules: [
    {
      moduleUuid,
      roles: ['board_editor'],
      permissions: ['module.update'] as PermissionCode[],
    },
  ],
}

function mountPage() {
  return mount(AdminModuleEditorPage, {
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
  routerState.route.params = { boardUuid, moduleUuid }
  routerState.route.query = {}
  routerState.replace.mockReset()
  routerState.push.mockReset()
  routerState.leaveGuards = []
  routerState.updateGuards = []
  getAdminBoard.mockReset()
  getMyPermissions.mockReset()
  listAdminModules.mockReset()
  createModule.mockReset()
  updateModule.mockReset()
  adminList.mockReset()

  getAdminBoard.mockResolvedValue(board)
  getMyPermissions.mockResolvedValue(editorPermissions)
  listAdminModules.mockResolvedValue({ items: [moduleFixture()], total: 1, limit: 100, offset: 0 })
  updateModule.mockResolvedValue(moduleFixture())
  createModule.mockResolvedValue({ ...moduleFixture(), uuid: '55555555-5555-4555-8555-555555555555' })
  adminList.mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 })
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('AdminModuleEditorPage loading', () => {
  it('resolves the exact module from the real paginated admin list', async () => {
    listAdminModules
      .mockResolvedValueOnce({
        items: [moduleFixture({ uuid: otherModuleUuid, name: 'Other' })],
        total: 2,
        limit: 100,
        offset: 0,
      })
      .mockResolvedValueOnce({ items: [moduleFixture()], total: 2, limit: 100, offset: 1 })
    const wrapper = await mountLoaded()

    expect(getAdminBoard).toHaveBeenCalledWith(boardUuid)
    expect(getMyPermissions).toHaveBeenCalledWith(boardUuid)
    expect(listAdminModules).toHaveBeenNthCalledWith(1, boardUuid, { limit: 100, offset: 0 })
    expect(listAdminModules).toHaveBeenNthCalledWith(2, boardUuid, { limit: 100, offset: 1 })
    expect(field<HTMLInputElement>('#module-name').value).toBe('Workspace FLAG')
    expect(document.body.textContent).toContain('Studio board · Workspace FLAG')
    wrapper.unmount()
  })

  it('accepts a module-scoped module.update grant', async () => {
    getMyPermissions.mockResolvedValue(moduleScopedPermissions)
    const wrapper = await mountLoaded()

    expect(document.querySelector('#module-name')).not.toBeNull()
    expect(document.body.textContent).not.toContain('No module authoring access')
    wrapper.unmount()
  })

  it('denies the page when the scoped module.update grant is missing', async () => {
    getMyPermissions.mockResolvedValue({
      boardUuid,
      roles: ['reviewer'],
      permissions: ['board.read'] as PermissionCode[],
      modules: [{ moduleUuid, roles: ['reviewer'], permissions: ['module.submissions.read'] as PermissionCode[] }],
    })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('No module authoring access')
    expect(document.querySelector('#module-name')).toBeNull()
    wrapper.unmount()
  })

  it('reports a module that is not part of this board instead of inventing one', async () => {
    listAdminModules.mockResolvedValue({
      items: [moduleFixture({ uuid: otherModuleUuid, name: 'Other' })],
      total: 1,
      limit: 100,
      offset: 0,
    })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('Module not found in this board')
    expect(document.querySelector('#module-name')).toBeNull()
    wrapper.unmount()
  })

  it('never infers write access from missing permission metadata', async () => {
    getMyPermissions.mockRejectedValue(new Error('permissions unavailable'))
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('Could not load module settings')
    expect(document.querySelector('#module-name')).toBeNull()
    wrapper.unmount()
  })
})

describe('AdminModuleEditorPage authoring', () => {
  it('saves the shared payload and keeps the draft after a failure', async () => {
    updateModule.mockRejectedValueOnce(new Error('server refused'))
    const wrapper = await mountLoaded()

    await setValue('#module-name', 'Renamed module')
    await submitForm()

    expect(updateModule).toHaveBeenCalledTimes(1)
    const [uuid, moduleId, body] = updateModule.mock.calls[0]
    expect(uuid).toBe(boardUuid)
    expect(moduleId).toBe(moduleUuid)
    expect(body).toMatchObject({ name: 'Renamed module', allowedTaskTypes: ['FLAG'], enabled: true, order: 0 })
    expect(body).not.toHaveProperty('type')

    expect(document.body.textContent).toContain('Could not save module')
    expect(field<HTMLInputElement>('#module-name').value).toBe('Renamed module')
    wrapper.unmount()
  })

  it('does not auto-save: nothing is written before an explicit submit', async () => {
    const wrapper = await mountLoaded()

    await setValue('#module-name', 'Unsaved rename')
    await flushPromises()

    expect(updateModule).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('focuses the rejected field instead of writing it', async () => {
    const wrapper = await mountLoaded()

    await setValue('#module-name', '')
    await submitForm()

    expect(updateModule).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('Name must be 1–128 characters.')
    expect(document.activeElement?.id).toBe('module-name')
    wrapper.unmount()
  })

  it('keeps the persisted instance policy on an unrelated save', async () => {    listAdminModules.mockResolvedValue({
      items: [
        moduleFixture({
          allowedTaskTypes: ['INSTANCE'],
          taskInstanceSettings: {
            maxConcurrentInstancesPerSubject: 2,
            defaultTtlSeconds: 1800,
            maxTtlSeconds: 7200,
            resetEnabled: false,
            extension: { enabled: true, seconds: 900, maxCount: 6 },
          },
        }),
      ],
      total: 1,
      limit: 100,
      offset: 0,
    })
    const wrapper = await mountLoaded()

    expect(field<HTMLInputElement>('#module-instance-default-ttl').value).toBe('0.5')
    await setValue('#module-name', 'Renamed lab')
    await submitForm()

    expect(updateModule).toHaveBeenCalledTimes(1)
    expect(updateModule.mock.calls[0][2].taskInstanceSettings).toEqual({
      maxConcurrentInstancesPerSubject: 2,
      defaultTtlSeconds: 1800,
      maxTtlSeconds: 7200,
      resetEnabled: false,
      extension: { enabled: true, seconds: 900, maxCount: 6 },
    })
    wrapper.unmount()
  })
})

describe('AdminModuleEditorPage create route', () => {
  beforeEach(() => {
    routerState.route.params = { boardUuid }
  })

  it('requires the board-level module.create grant', async () => {
    getMyPermissions.mockResolvedValue({
      boardUuid,
      roles: ['reviewer'],
      permissions: ['board.read'] as PermissionCode[],
      modules: [],
    })
    const wrapper = await mountLoaded()

    expect(document.body.textContent).toContain('No module authoring access')
    expect(document.querySelector('#module-name')).toBeNull()
    wrapper.unmount()
  })

  it('creates the module and continues on the real edit route', async () => {
    const wrapper = await mountLoaded()

    // Creating never reads the module list; there is no module to resolve yet.
    expect(listAdminModules).not.toHaveBeenCalled()
    await setValue('#module-name', 'New flag module')
    await submitForm()

    expect(createModule).toHaveBeenCalledTimes(1)
    const [uuid, body] = createModule.mock.calls[0]
    expect(uuid).toBe(boardUuid)
    expect(body).toMatchObject({ name: 'New flag module', type: 'TASKS', allowedTaskTypes: ['FLAG'] })
    expect(routerState.replace).toHaveBeenCalledWith(
      `/admin/boards/${boardUuid}/modules/55555555-5555-4555-8555-555555555555/edit`,
    )
    wrapper.unmount()
  })
})

describe('AdminModuleEditorPage dirty guard', () => {
  it('blocks a route change while dirty and leaves only after one confirmation', async () => {
    const wrapper = await mountLoaded()

    expect(routerState.leaveGuards).toHaveLength(1)
    const guard = routerState.leaveGuards[0]
    expect(guard({ fullPath: `/admin/boards/${boardUuid}?section=content` })).toBe(true)

    await setValue('#module-name', 'Unsaved rename')
    expect(guard({ fullPath: `/admin/boards/${boardUuid}?section=content` })).toBe(false)
    await flushPromises()
    expect(document.body.textContent).toContain('Discard module changes?')
    expect(routerState.push).not.toHaveBeenCalled()

    buttonByText('Discard changes')!.dispatchEvent(new Event('click', { bubbles: true }))
    await flushPromises()

    expect(routerState.push).toHaveBeenCalledWith(`/admin/boards/${boardUuid}?section=content`)
    wrapper.unmount()
  })

  it('blocks a same-record module switch while dirty instead of reloading the draft', async () => {
    const wrapper = await mountLoaded()
    expect(routerState.updateGuards).toHaveLength(1)
    const update = routerState.updateGuards[0]

    const from = { params: { boardUuid, moduleUuid } }
    const to = {
      fullPath: `/admin/boards/${boardUuid}/modules/${otherModuleUuid}/edit`,
      params: { boardUuid, moduleUuid: otherModuleUuid },
    }

    // Clean form: switching modules is an ordinary navigation.
    expect(update(to, from)).toBe(true)

    await setValue('#module-name', 'Unsaved rename')
    const loadsBefore = listAdminModules.mock.calls.length
    expect(update(to, from)).toBe(false)
    await flushPromises()

    expect(document.body.textContent).toContain('Discard module changes?')
    // The blocked navigation never reached the page, so nothing was reloaded.
    expect(listAdminModules.mock.calls.length).toBe(loadsBefore)
    expect(field<HTMLInputElement>('#module-name').value).toBe('Unsaved rename')
    wrapper.unmount()
  })

  it('does not guard a query-only change on the same module', async () => {
    const wrapper = await mountLoaded()
    const update = routerState.updateGuards[0]

    await setValue('#module-name', 'Unsaved rename')
    const from = { params: { boardUuid, moduleUuid } }
    const to = {
      fullPath: `/admin/boards/${boardUuid}/modules/${moduleUuid}/edit?section=audience`,
      params: { boardUuid, moduleUuid },
    }

    expect(update(to, from)).toBe(true)
    expect(document.body.textContent).not.toContain('Discard module changes?')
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

    // The disposed page wrote nothing and left no dialog behind.
    expect(document.body.textContent).not.toContain('Discard module changes?')
    expect(document.querySelector('#module-name')).toBeNull()
  })
})
