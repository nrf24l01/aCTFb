import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  RECENT_MODULES_LIMIT,
  RECENT_MODULES_STORAGE_KEY,
  clearRecentModule,
  clearRecentModules,
  getRecentModulesStorage,
  readLatestRecentModule,
  readRecentModules,
  recordParticipantModuleVisit,
  recordRecentModule,
  useRecentModuleLifecycle,
} from '@/features/boards/recentModules'

const session = vi.hoisted(() => ({ current: null as null | {
  status: string
  user: { uuid: string; roles: string[] } | null
} }))

vi.mock('@/features/auth/session', () => ({
  useSession: () => ({ state: session.current }),
}))

const ACCOUNT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const ACCOUNT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const BOARD_1 = '11111111-1111-4111-8111-111111111111'
const BOARD_2 = '22222222-2222-4222-8222-222222222222'
const MODULE_1 = '33333333-3333-4333-8333-333333333333'
const MODULE_2 = '44444444-4444-4444-8444-444444444444'
const MODULE_3 = '55555555-5555-4555-8555-555555555555'

function uuidFor(index: number): string {
  return `${String(index).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`
}

function accountKey(accountUuid: string): string {
  return `${RECENT_MODULES_STORAGE_KEY}.${accountUuid}`
}

function board(overrides: Record<string, unknown> = {}) {
  return {
    uuid: BOARD_1,
    joined: true,
    preview: false,
    canParticipate: true,
    ...overrides,
  } as Parameters<typeof recordParticipantModuleVisit>[0]['board']
}

function module(overrides: Record<string, unknown> = {}) {
  return {
    uuid: MODULE_1,
    boardUuid: BOARD_1,
    status: 'ACTIVE',
    preview: false,
    canParticipate: true,
    ...overrides,
  } as Parameters<typeof recordParticipantModuleVisit>[0]['module']
}

function mountLifecycle() {
  return mount(defineComponent({
    setup() {
      useRecentModuleLifecycle()
      return () => h('div')
    },
  }))
}

beforeEach(() => {
  window.localStorage.clear()
  session.current = reactive({
    status: 'authenticated',
    user: { uuid: ACCOUNT_A, roles: ['user'] },
  })
})

describe('recent module storage', () => {
  it('stores only the versioned board/module identifiers under an account-scoped key', () => {
    recordRecentModule({
      accountUuid: ACCOUNT_A,
      boardUuid: BOARD_1,
      moduleUuid: MODULE_1,
      visitedAt: '2026-12-08T10:00:00.000Z',
    })

    const raw = window.localStorage.getItem(accountKey(ACCOUNT_A))
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw!)).toEqual({
      version: 1,
      modules: [{ boardUuid: BOARD_1, moduleUuid: MODULE_1, visitedAt: '2026-12-08T10:00:00.000Z' }],
    })
    // No unscoped/global entry and nothing that could carry a secret.
    expect(window.localStorage.getItem(RECENT_MODULES_STORAGE_KEY)).toBeNull()
    expect(raw).not.toMatch(/flag\{|taskUuid|token|answer/i)
  })

  it('keeps only the latest module of each board and a newest-first global list', () => {
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_1 })
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_2 })
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_2, moduleUuid: MODULE_3 })

    expect(readRecentModules(ACCOUNT_A).map((entry) => entry.moduleUuid)).toEqual([MODULE_3, MODULE_2])
    expect(readLatestRecentModule(ACCOUNT_A)?.moduleUuid).toBe(MODULE_3)
    expect(readLatestRecentModule(ACCOUNT_A, BOARD_1)?.moduleUuid).toBe(MODULE_2)
    expect(readLatestRecentModule(ACCOUNT_A, BOARD_2)?.moduleUuid).toBe(MODULE_3)
  })

  it(`bounds the stored history at ${RECENT_MODULES_LIMIT} boards`, () => {
    for (let index = 0; index < RECENT_MODULES_LIMIT + 5; index += 1) {
      recordRecentModule({
        accountUuid: ACCOUNT_A,
        boardUuid: uuidFor(index),
        moduleUuid: uuidFor(index),
      })
    }

    const entries = readRecentModules(ACCOUNT_A)
    expect(entries).toHaveLength(RECENT_MODULES_LIMIT)
    expect(entries[0]!.boardUuid).toBe(uuidFor(RECENT_MODULES_LIMIT + 4))
    expect(entries.some((entry) => entry.boardUuid === uuidFor(0))).toBe(false)
  })

  it('treats corrupt, foreign and non-UUID payloads as no history', () => {
    window.localStorage.setItem(accountKey(ACCOUNT_A), '{not json')
    expect(readRecentModules(ACCOUNT_A)).toEqual([])

    window.localStorage.setItem(accountKey(ACCOUNT_A), JSON.stringify({
      version: 1,
      modules: [
        { boardUuid: 'joined-slug', moduleUuid: MODULE_1 },
        { boardUuid: BOARD_1, moduleUuid: '/boards/../../etc/passwd' },
        { boardUuid: BOARD_1, moduleUuid: MODULE_1 },
      ],
    }))
    expect(readRecentModules(ACCOUNT_A)).toEqual([{ boardUuid: BOARD_1, moduleUuid: MODULE_1 }])

    // A foreign account's key is never read for the current account.
    recordRecentModule({ accountUuid: ACCOUNT_B, boardUuid: BOARD_2, moduleUuid: MODULE_3 })
    expect(readRecentModules(ACCOUNT_A)).toHaveLength(1)
    expect(readRecentModules(ACCOUNT_A).some((entry) => entry.boardUuid === BOARD_2)).toBe(false)
    expect(readLatestRecentModule(ACCOUNT_A, BOARD_2)).toBeNull()
  })

  it('drops unsafe extra fields instead of trusting them', () => {
    window.localStorage.setItem(accountKey(ACCOUNT_A), JSON.stringify({
      version: 1,
      modules: [{
        boardUuid: BOARD_1,
        moduleUuid: MODULE_1,
        flag: 'flag{secret}',
        taskUuid: MODULE_2,
        token: 'eyJhbGciOi',
        visitedAt: 'not-a-date',
      }],
    }))

    const [entry] = readRecentModules(ACCOUNT_A)
    expect(entry).toEqual({ boardUuid: BOARD_1, moduleUuid: MODULE_1 })
    expect(Object.keys(entry!)).toEqual(['boardUuid', 'moduleUuid'])
  })

  it('does not throw when storage is disabled', () => {
    const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    expect(getRecentModulesStorage()).toBeNull()
    expect(() =>
      recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_1 }),
    ).not.toThrow()
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
    expect(() => clearRecentModules(ACCOUNT_A)).not.toThrow()
    getter.mockRestore()
  })

  it('clears one board on revocation and the whole account on sign-out', () => {
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_1 })
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_2, moduleUuid: MODULE_3 })
    recordRecentModule({ accountUuid: ACCOUNT_B, boardUuid: BOARD_2, moduleUuid: MODULE_3 })

    clearRecentModule(ACCOUNT_A, BOARD_1)
    expect(readLatestRecentModule(ACCOUNT_A, BOARD_1)).toBeNull()
    expect(readLatestRecentModule(ACCOUNT_A, BOARD_2)).not.toBeNull()

    clearRecentModules(ACCOUNT_A)
    expect(window.localStorage.getItem(accountKey(ACCOUNT_A))).toBeNull()
    expect(readRecentModules(ACCOUNT_B)).toHaveLength(1)
  })
})

describe('participant module visit recording', () => {
  const base = { status: 'authenticated', accountUuid: ACCOUNT_A }

  it('records a real participant read of an active module', () => {
    recordParticipantModuleVisit({ ...base, board: board(), module: module() })
    expect(readLatestRecentModule(ACCOUNT_A)?.moduleUuid).toBe(MODULE_1)
  })

  it('never records anonymous, preview, unjoined or ineligible reads', () => {
    recordParticipantModuleVisit({
      ...base,
      status: 'anonymous',
      board: board(),
      module: module(),
    })
    recordParticipantModuleVisit({
      ...base,
      accountUuid: null,
      board: board(),
      module: module(),
    })
    recordParticipantModuleVisit({
      ...base,
      board: board({ preview: true }),
      module: module({ preview: true }),
    })
    recordParticipantModuleVisit({
      ...base,
      board: board({ joined: false }),
      module: module({ canParticipate: false }),
    })
    recordParticipantModuleVisit({
      ...base,
      board: board(),
      module: module({ canParticipate: false }),
    })
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
  })

  it('never records a closed module or a mismatched board', () => {
    recordParticipantModuleVisit({ ...base, board: board(), module: module({ status: 'DISABLED' }) })
    recordParticipantModuleVisit({ ...base, board: board(), module: module({ status: 'FINISHED' }) })
    recordParticipantModuleVisit({ ...base, board: board(), module: module({ status: 'UPCOMING' }) })
    recordParticipantModuleVisit({
      ...base,
      board: board(),
      module: module({ boardUuid: BOARD_2 }),
    })
    expect(readRecentModules(ACCOUNT_A)).toEqual([])
  })
})

describe('recent module lifecycle', () => {
  it('clears the signed-out account and keeps another account untouched', async () => {
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_1 })
    recordRecentModule({ accountUuid: ACCOUNT_B, boardUuid: BOARD_2, moduleUuid: MODULE_3 })
    const wrapper = mountLifecycle()

    session.current!.status = 'anonymous'
    session.current!.user = null
    await nextTick()

    expect(window.localStorage.getItem(accountKey(ACCOUNT_A))).toBeNull()
    expect(readRecentModules(ACCOUNT_B)).toHaveLength(1)
    wrapper.unmount()
  })

  it('clears the previous account on a direct identity switch', async () => {
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_1 })
    const wrapper = mountLifecycle()

    session.current!.user = { uuid: ACCOUNT_B, roles: ['user'] }
    await nextTick()

    expect(window.localStorage.getItem(accountKey(ACCOUNT_A))).toBeNull()
    wrapper.unmount()
  })

  it('keeps the hint across bootstrap and transient session states', async () => {
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_1 })
    session.current = reactive({ status: 'loading', user: null })
    const wrapper = mountLifecycle()

    session.current.status = 'unavailable'
    await nextTick()
    expect(readRecentModules(ACCOUNT_A)).toHaveLength(1)

    session.current.status = 'authenticated'
    session.current.user = { uuid: ACCOUNT_A, roles: ['user'] }
    await nextTick()
    expect(readRecentModules(ACCOUNT_A)).toHaveLength(1)
    wrapper.unmount()
  })

  it('keeps the hint when the same account re-bootstraps', async () => {
    recordRecentModule({ accountUuid: ACCOUNT_A, boardUuid: BOARD_1, moduleUuid: MODULE_1 })
    const wrapper = mountLifecycle()
    const state = session.current!

    state.status = 'loading'
    await nextTick()
    state.status = 'authenticated'
    await nextTick()

    expect(readRecentModules(ACCOUNT_A)).toHaveLength(1)
    wrapper.unmount()
  })
})
