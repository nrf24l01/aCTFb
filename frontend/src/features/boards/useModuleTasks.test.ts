import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, reactive, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useModuleTasks } from '@/features/boards/useModuleTasks'
import { boardsApi } from '@/features/boards/api/boards'
import { readRecentModules } from '@/features/boards/recentModules'
import { ApiError } from '@/shared/api/errors'
import type { Board, Module } from '@/shared/types/api'

interface SessionState {
  status: string
  user: { uuid: string; roles: string[] } | null
}

const session = vi.hoisted(() => ({ current: null as SessionState | null }))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: session.current }),
}))

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: { getBoard: vi.fn(), getModule: vi.fn(), listTasks: vi.fn() },
}))

const getBoard = vi.mocked(boardsApi.getBoard)
const getModule = vi.mocked(boardsApi.getModule)
const listTasks = vi.mocked(boardsApi.listTasks)

const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ACCOUNT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const BOARD_1 = '11111111-1111-4111-8111-111111111111'
const MODULE_1 = '33333333-3333-4333-8333-333333333333'
const MODULE_2 = '44444444-4444-4444-8444-444444444444'

const board: Board = {
  uuid: BOARD_1,
  slug: 'board-one',
  name: 'Board one',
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

const moduleItem: Module = {
  uuid: MODULE_1,
  boardUuid: BOARD_1,
  name: 'Web exploitation',
  type: 'TASKS',
  allowedTaskTypes: ['FLAG'],
  status: 'ACTIVE',
  audienceUuids: [],
  order: 1,
  description: '',
  preview: false,
  canParticipate: true,
  taskProgress: { solvedTasks: 1, totalTasks: 2 },
}

function mountTasks() {
  const boardUuid = ref(BOARD_1)
  const moduleUuid = ref(MODULE_1)
  let tasks: ReturnType<typeof useModuleTasks> | null = null
  const wrapper = mount(defineComponent({
    setup() {
      tasks = useModuleTasks({
        boardUuid: computed(() => boardUuid.value),
        moduleUuid: computed(() => moduleUuid.value),
      })
      return () => h('div')
    },
  }))
  return { wrapper, boardUuid, moduleUuid, tasks: () => tasks! }
}

beforeEach(() => {
  window.localStorage.clear()
  getBoard.mockReset()
  getModule.mockReset()
  listTasks.mockReset()
  session.current = reactive({
    status: 'authenticated',
    user: { uuid: ACCOUNT_A, roles: ['user'] },
  })
  getBoard.mockResolvedValue(board)
  getModule.mockResolvedValue(moduleItem)
  listTasks.mockResolvedValue({ items: [], limit: 100, offset: 0, total: 0 })
})

describe('module load resume hint recording', () => {
  it('clears settled protected module state synchronously on logout', async () => {
    const { wrapper, tasks } = mountTasks()
    await flushPromises()
    expect(tasks().module.value).toEqual(moduleItem)

    session.current!.status = 'anonymous'
    expect(tasks().module.value).toBeNull()
    expect(tasks().board.value).toBeNull()
    expect(tasks().tasks.value).toEqual([])
    wrapper.unmount()
  })

  it('discards the prior account initial read instead of displaying it under a new account', async () => {
    let resolveOld!: (value: Module) => void
    let resolveNew!: (value: Module) => void
    getModule
      .mockImplementationOnce(() => new Promise<Module>((resolve) => { resolveOld = resolve }))
      .mockImplementationOnce(() => new Promise<Module>((resolve) => { resolveNew = resolve }))
    const { wrapper, tasks } = mountTasks()
    await flushPromises()
    session.current!.user = { uuid: ACCOUNT_B, roles: ['user'] }
    await flushPromises()
    resolveOld({ ...moduleItem, name: 'Private account A content' })
    await flushPromises()
    expect(tasks().module.value).toBeNull()
    expect(listTasks).not.toHaveBeenCalled()

    resolveNew({ ...moduleItem, name: 'Account B module' })
    await flushPromises()
    expect(tasks().module.value?.name).toBe('Account B module')
    wrapper.unmount()
  })

  it('discards a pending background module refresh after logout', async () => {
    const { wrapper, tasks } = mountTasks()
    await flushPromises()
    let resolveRefresh!: (value: Module) => void
    getModule.mockImplementationOnce(
      () => new Promise<Module>((resolve) => { resolveRefresh = resolve }),
    )
    const pending = tasks().refreshProgress()
    session.current!.status = 'anonymous'
    resolveRefresh({ ...moduleItem, name: 'Stale private module' })
    await pending
    expect(tasks().module.value).toBeNull()
    expect(tasks().tasks.value).toEqual([])
    wrapper.unmount()
  })

  it('records the successful participant module read', async () => {
    const { wrapper } = mountTasks()
    await flushPromises()

    expect(readRecentModules(ACCOUNT_A)).toEqual([
      expect.objectContaining({ boardUuid: BOARD_1, moduleUuid: MODULE_1 }),
    ])
    // Only identifiers are persisted, never task content or answers.
    const raw = window.localStorage.getItem(`actfb.recent-modules.v1.${ACCOUNT_A}`)
    expect(raw).not.toMatch(/task-1|flag\{|answer/i)
    wrapper.unmount()
  })

  it('never records an in-flight read under a switched account identity', async () => {
    let resolveBoard!: (value: Board) => void
    let resolveModule!: (value: Module) => void
    getBoard.mockImplementationOnce(
      () => new Promise<Board>((resolve) => { resolveBoard = resolve }),
    ).mockImplementationOnce(() => new Promise<Board>(() => {}))
    getModule.mockImplementationOnce(
      () => new Promise<Module>((resolve) => { resolveModule = resolve }),
    ).mockImplementationOnce(() => new Promise<Module>(() => {}))
    const { wrapper } = mountTasks()
    await flushPromises()

    // The identity switches while the participant read is still in flight.
    if (session.current) session.current.user = { uuid: ACCOUNT_B, roles: ['user'] }
    resolveBoard(board)
    resolveModule(moduleItem)
    await flushPromises()

    // The read was started as account A: it must never land in B's store, and
    // a mid-flight switch must not resurrect A's cleared hint either.
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    expect(window.localStorage.getItem(`actfb.recent-modules.v1.${ACCOUNT_B}`)).toBeNull()
    wrapper.unmount()
  })

  it('keeps only the latest module of the board when the route moves on', async () => {
    const { wrapper, moduleUuid } = mountTasks()
    await flushPromises()

    getModule.mockResolvedValue({ ...moduleItem, uuid: MODULE_2, name: 'Crypto' })
    moduleUuid.value = MODULE_2
    await flushPromises()

    const entries = readRecentModules(ACCOUNT_A)
    expect(entries).toHaveLength(1)
    expect(entries[0]!.moduleUuid).toBe(MODULE_2)
    wrapper.unmount()
  })

  it('does not record a staff preview read', async () => {
    getBoard.mockResolvedValue({ ...board, joined: false, preview: true, canParticipate: false })
    getModule.mockResolvedValue({ ...moduleItem, preview: true, canParticipate: false })
    const { wrapper } = mountTasks()
    await flushPromises()

    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    wrapper.unmount()
  })

  it('does not record an unjoined or closed module read', async () => {
    getBoard.mockResolvedValue({ ...board, joined: false, canParticipate: false })
    getModule.mockResolvedValue({ ...moduleItem, canParticipate: false })
    const unjoined = mountTasks()
    await flushPromises()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    unjoined.wrapper.unmount()

    getBoard.mockResolvedValue(board)
    getModule.mockResolvedValue({ ...moduleItem, status: 'FINISHED' })
    const closed = mountTasks()
    await flushPromises()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    closed.wrapper.unmount()
  })

  it('does not record a denied load', async () => {
    getBoard.mockRejectedValue(new ApiError(403, {
      code: 'BOARD_ACCESS_DENIED',
      message: 'No access',
      path: '/api/v2/boards',
      timestamp: '2026-12-08T09:00:00Z',
      traceId: 'trace-denied',
    }))
    const { wrapper, tasks } = mountTasks()
    await flushPromises()

    expect(tasks().error).not.toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    wrapper.unmount()
  })
})
