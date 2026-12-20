import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadAllAdminModules } from './loadAllAdminModules'
import { boardsApi } from '@/features/boards/api/boards'
import type { AdminModule } from '@/shared/types/api'

vi.mock('@/features/boards/api/boards', () => ({ boardsApi: { listAdminModules: vi.fn() } }))

const listAdminModules = vi.mocked(boardsApi.listAdminModules)

function moduleFor(uuid: string): AdminModule {
  return {
    uuid,
    boardUuid: 'b1',
    name: `Module ${uuid}`,
    type: 'TASKS',
    allowedTaskTypes: ['FLAG'],
    status: 'ACTIVE',
    audienceUuids: [],
    order: 0,
    description: 'Flag tasks',
    enabled: true,
    preview: false,
    canParticipate: false,
    taskInstanceSettings: null,
  }
}

beforeEach(() => listAdminModules.mockReset())

describe('loadAllAdminModules', () => {
  it('returns a single page without a second request', async () => {
    listAdminModules.mockResolvedValue({ items: [moduleFor('m1')], total: 1, limit: 100, offset: 0 })
    const result = await loadAllAdminModules('b1')
    expect(result.items.map((m) => m.uuid)).toEqual(['m1'])
    expect(result.total).toBe(1)
    expect(listAdminModules).toHaveBeenCalledTimes(1)
    expect(listAdminModules).toHaveBeenCalledWith('b1', { limit: 100, offset: 0 })
  })

  it('walks pages until offset reaches total', async () => {
    listAdminModules.mockImplementation(async (_uuid, query) =>
      query?.offset
        ? { items: [moduleFor('m-end')], total: 101, limit: 100, offset: 100 }
        : {
            items: Array.from({ length: 100 }, (_, i) => moduleFor(`m1-${i}`)),
            total: 101,
            limit: 100,
            offset: 0,
          },
    )
    const result = await loadAllAdminModules('b1')
    expect(result.items.length).toBe(101)
    expect(result.total).toBe(101)
    expect(listAdminModules).toHaveBeenCalledTimes(2)
    expect(listAdminModules).toHaveBeenLastCalledWith('b1', { limit: 100, offset: 100 })
  })

  it('continues a resumed walk after an already-fetched first page', async () => {
    listAdminModules.mockResolvedValue({
      items: [moduleFor('m-end')],
      total: 101,
      limit: 100,
      offset: 100,
    })
    const result = await loadAllAdminModules('b1', {
      resume: {
        items: Array.from({ length: 100 }, (_, i) => moduleFor(`m1-${i}`)),
        total: 101,
        limit: 100,
        offset: 0,
      },
    })
    expect(result.items.length).toBe(101)
    expect(listAdminModules).toHaveBeenCalledTimes(1)
    expect(listAdminModules).toHaveBeenCalledWith('b1', { limit: 100, offset: 100 })
  })

  it('skips the walk entirely when the resumed page is already complete', async () => {
    const result = await loadAllAdminModules('b1', {
      resume: { items: [moduleFor('m1')], total: 1, limit: 100, offset: 0 },
    })
    expect(result.items.map((m) => m.uuid)).toEqual(['m1'])
    expect(result.total).toBe(1)
    expect(listAdminModules).not.toHaveBeenCalled()
  })

  it('stops after fifty pages when the API keeps claiming a larger total', async () => {
    listAdminModules.mockImplementation(async () => ({
      items: Array.from({ length: 100 }, (_, i) => moduleFor(`m${i}`)),
      total: 1_000_000,
      limit: 100,
      offset: 0,
    }))
    const result = await loadAllAdminModules('b1')
    expect(listAdminModules).toHaveBeenCalledTimes(50)
    expect(result.items.length).toBe(5000)
    expect(result.items.length).toBeLessThan(result.total)
  })
})
