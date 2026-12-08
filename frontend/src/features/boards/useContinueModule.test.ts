import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h, reactive } from 'vue'
import type { ComputedRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useContinueModule } from '@/features/boards/useContinueModule'
import { boardsApi } from '@/features/boards/api/boards'
import { readRecentModules, recordRecentModule } from '@/features/boards/recentModules'
import { ApiError, NetworkError } from '@/shared/api/errors'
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
  boardsApi: { getBoard: vi.fn(), getModule: vi.fn() },
}))

const getBoard = vi.mocked(boardsApi.getBoard)
const getModule = vi.mocked(boardsApi.getModule)

const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ACCOUNT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const BOARD_1 = '11111111-1111-4111-8111-111111111111'
const BOARD_2 = '22222222-2222-4222-8222-222222222222'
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
}

function denied(status = 403): ApiError {
  return new ApiError(status, {
    code: 'BOARD_ACCESS_DENIED',
    message: 'No access',
    path: '/api/v2/boards',
    timestamp: '2026-12-08T09:00:00Z',
    traceId: 'trace-denied',
  })
}

interface ContinueHandle {
  target: () => ReturnType<typeof useContinueModule>['target']['value']
  revalidate: () => Promise<void>
}

function mountContinue(options: { boardUuid?: ComputedRef<string> } = {}): {
  wrapper: ReturnType<typeof mount>
  handle: ContinueHandle
} {
  const handle: ContinueHandle = { target: () => null, revalidate: async () => {} }
  const wrapper = mount(defineComponent({
    setup() {
      const { target, revalidate } = useContinueModule(options)
      handle.target = () => target.value
      handle.revalidate = revalidate
      return () => h('div')
    },
  }))
  return { wrapper, handle }
}

function seed(accountUuid = ACCOUNT_A, boardUuid = BOARD_1, moduleUuid = MODULE_1) {
  recordRecentModule({ accountUuid, boardUuid, moduleUuid })
}

beforeEach(() => {
  window.localStorage.clear()
  getBoard.mockReset()
  getModule.mockReset()
  session.current = reactive({
    status: 'authenticated',
    user: { uuid: ACCOUNT_A, roles: ['user'] },
  })
  getBoard.mockResolvedValue(board)
  getModule.mockResolvedValue(moduleItem)
})

describe('continue module target', () => {
  it('revalidates the stored hint and returns the canonical module path', async () => {
    seed()
    const { wrapper, handle } = mountContinue()
    await flushPromises()

    expect(getBoard).toHaveBeenCalledWith(BOARD_1)
    expect(getModule).toHaveBeenCalledWith(BOARD_1, MODULE_1)
    expect(handle.target()).toEqual({
      boardUuid: BOARD_1,
      moduleUuid: MODULE_1,
      boardName: 'Board one',
      moduleName: 'Web exploitation',
      path: `/boards/${BOARD_1}/modules/${MODULE_1}`,
    })
    expect(handle.target()!.path).not.toContain('task=')
    wrapper.unmount()
  })

  it('shows nothing and makes no request without a stored hint', async () => {
    const { wrapper, handle } = mountContinue()
    await flushPromises()

    expect(getBoard).not.toHaveBeenCalled()
    expect(getModule).not.toHaveBeenCalled()
    expect(handle.target()).toBeNull()
    wrapper.unmount()
  })

  it('shows nothing for an anonymous visitor even with a stored hint', async () => {
    seed()
    session.current = reactive({ status: 'anonymous', user: null })
    const { wrapper, handle } = mountContinue()
    await flushPromises()

    expect(getBoard).not.toHaveBeenCalled()
    expect(handle.target()).toBeNull()
    // The hint is not the current principal's data, so it is not touched either.
    expect(readRecentModules(ACCOUNT_A)).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('continue module denial and closure', () => {
  it('clears the hint on a definite board denial', async () => {
    seed()
    getBoard.mockRejectedValue(denied(403))
    const { wrapper, handle } = mountContinue()
    await flushPromises()

    expect(handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    wrapper.unmount()
  })

  it('clears the hint when the module no longer exists', async () => {
    seed()
    getModule.mockRejectedValue(denied(404))
    const { wrapper, handle } = mountContinue()
    await flushPromises()

    expect(handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    wrapper.unmount()
  })

  it('clears the hint for a staff preview or an unjoined board', async () => {
    seed()
    getBoard.mockResolvedValue({ ...board, preview: true })
    getModule.mockResolvedValue({ ...moduleItem, preview: true })
    const preview = mountContinue()
    await flushPromises()
    expect(preview.handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    preview.wrapper.unmount()

    seed()
    getBoard.mockResolvedValue({ ...board, joined: false, canParticipate: false })
    getModule.mockResolvedValue({ ...moduleItem, canParticipate: false })
    const unjoined = mountContinue()
    await flushPromises()
    expect(unjoined.handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    unjoined.wrapper.unmount()
  })

  it('clears a disabled or finished module but keeps an upcoming one', async () => {
    seed()
    getModule.mockResolvedValue({ ...moduleItem, status: 'DISABLED' })
    const disabled = mountContinue()
    await flushPromises()
    expect(disabled.handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    disabled.wrapper.unmount()

    seed()
    getModule.mockResolvedValue({ ...moduleItem, status: 'FINISHED' })
    const finished = mountContinue()
    await flushPromises()
    expect(finished.handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    finished.wrapper.unmount()

    seed()
    getModule.mockResolvedValue({ ...moduleItem, status: 'UPCOMING' })
    const upcoming = mountContinue()
    await flushPromises()
    expect(upcoming.handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toHaveLength(1)
    upcoming.wrapper.unmount()
  })
})

describe('continue module transport failures and stale responses', () => {
  it('hides the target on a network error but keeps the hint for a later retry', async () => {
    seed()
    getBoard.mockRejectedValueOnce(new NetworkError())
    const { wrapper, handle } = mountContinue()
    await flushPromises()

    expect(handle.target()).toBeNull()
    expect(readRecentModules(ACCOUNT_A)).toHaveLength(1)

    getBoard.mockResolvedValue(board)
    await handle.revalidate()
    await flushPromises()

    expect(handle.target()?.moduleUuid).toBe(MODULE_1)
    wrapper.unmount()
  })

  it('drops a response that arrives after the account changed', async () => {
    seed()
    let resolveBoard: (value: Board) => void = () => {}
    getBoard.mockImplementationOnce(() => new Promise((resolve) => {
      resolveBoard = resolve
    }))
    const { wrapper, handle } = mountContinue()
    await flushPromises()

    // Another account takes over while the first account's read is in flight.
    session.current!.user = { uuid: ACCOUNT_B, roles: ['user'] }
    await flushPromises()

    resolveBoard(board)
    await flushPromises()

    expect(handle.target()).toBeNull()
    wrapper.unmount()
  })

  it('uses the board-scoped hint instead of the global newest one', async () => {
    seed(ACCOUNT_A, BOARD_2, MODULE_2)
    seed(ACCOUNT_A, BOARD_1, MODULE_1)
    getBoard.mockResolvedValue(board)
    getModule.mockResolvedValue(moduleItem)

    const boardUuid = computed(() => BOARD_1)
    const { wrapper, handle } = mountContinue({ boardUuid })
    await flushPromises()

    expect(getBoard).toHaveBeenCalledTimes(1)
    expect(getBoard).toHaveBeenCalledWith(BOARD_1)
    expect(handle.target()?.moduleUuid).toBe(MODULE_1)
    wrapper.unmount()
  })
})
