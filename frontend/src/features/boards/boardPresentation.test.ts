import { describe, expect, it } from 'vitest'
import {
  boardActionLabel,
  boardModuleSummary,
  moduleTypeLabel,
  moduleWorkspacePath,
  scheduleSummary,
  standingSummary,
  uniqueBoards,
} from '@/features/boards/boardPresentation'
import type { BoardListItem } from '@/shared/types/api'

const baseBoard: BoardListItem = {
  uuid: 'board-1',
  slug: 'demo-board',
  name: 'Demo board',
  moduleTypes: ['TASKS'],
  modulesCount: 1,
  participationMode: 'INDIVIDUAL',
  registrationMode: 'OPEN',
  status: 'ACTIVE',
  rating: { visibility: 'PUBLIC' },
  joined: false,
}

describe('scheduleSummary', () => {
  it('renders only the server dates that exist', () => {
    expect(scheduleSummary({ startsAt: '2026-12-07T09:00:00Z', endsAt: '2026-12-08T09:00:00Z' })).toBe(
      '07 Dec 2026, 09:00 UTC → 08 Dec 2026, 09:00 UTC',
    )
    expect(scheduleSummary({ startsAt: '2026-12-07T09:00:00Z' })).toBe('Starts 07 Dec 2026, 09:00 UTC')
    expect(scheduleSummary({ endsAt: '2026-12-08T09:00:00Z' })).toBe('Ends 08 Dec 2026, 09:00 UTC')
  })

  it('returns an empty label instead of unscheduled boilerplate', () => {
    expect(scheduleSummary({})).toBe('')
    expect(scheduleSummary({ startsAt: null, endsAt: null })).toBe('')
  })

  it('drops an unparseable date rather than printing a dash placeholder', () => {
    expect(scheduleSummary({ startsAt: 'not-a-date' })).toBe('')
    expect(scheduleSummary({ startsAt: 'not-a-date', endsAt: '2026-12-08T09:00:00Z' })).toBe(
      'Ends 08 Dec 2026, 09:00 UTC',
    )
  })
})

describe('moduleTypeLabel', () => {
  it('maps every native module type to a readable label', () => {
    expect(moduleTypeLabel('TASKS')).toBe('Tasks')
    expect(moduleTypeLabel('PENTEST')).toBe('Pentest')
    expect(moduleTypeLabel('ATTACK_DEFENSE')).toBe('Attack & Defense')
    expect(moduleTypeLabel('EXTENSION')).toBe('Extension')
  })

  it('never echoes an unknown raw enum value', () => {
    expect(moduleTypeLabel('SOMETHING_ELSE')).toBe('Module')
  })
})

describe('boardModuleSummary', () => {
  it('combines the module count with readable format labels', () => {
    expect(boardModuleSummary({ modulesCount: 4, moduleTypes: ['TASKS', 'PENTEST'] })).toBe(
      '4 modules · Tasks, Pentest',
    )
    expect(boardModuleSummary({ modulesCount: 1, moduleTypes: ['TASKS'] })).toBe('1 module · Tasks')
  })

  it('states an empty module list without raw enum values', () => {
    expect(boardModuleSummary({ modulesCount: 0, moduleTypes: [] })).toBe('No modules yet')
    expect(boardModuleSummary({ modulesCount: 3, moduleTypes: [] })).toBe('3 modules')
  })
})

describe('boardActionLabel', () => {
  it('offers one action per membership state', () => {
    expect(boardActionLabel({ joined: true })).toBe('Open')
    expect(boardActionLabel({ joined: false })).toBe('View')
  })
})

describe('moduleWorkspacePath', () => {
  const module = {
    uuid: 'module-1',
    boardUuid: 'board-1',
    name: 'Module',
    status: 'ACTIVE',
    audienceUuids: [],
    order: 1,
    allowedTaskTypes: ['FLAG'],
  } as const

  it('keeps the native format route for AD and Pentest modules', () => {
    expect(moduleWorkspacePath({ ...module, type: 'PENTEST' })).toBe('/boards/board-1/modules/module-1/pentest')
    expect(moduleWorkspacePath({ ...module, type: 'ATTACK_DEFENSE' })).toBe(
      '/boards/board-1/modules/module-1/attack-defense',
    )
  })

  it('uses the shared module workspace for task and extension modules', () => {
    expect(moduleWorkspacePath({ ...module, type: 'TASKS' })).toBe('/boards/board-1/modules/module-1')
    expect(moduleWorkspacePath({ ...module, type: 'EXTENSION' })).toBe('/boards/board-1/modules/module-1')
  })
})

describe('standingSummary', () => {
  it('keeps the participant facts on one line', () => {
    expect(
      standingSummary({ joinedAt: '2026-11-26T09:00:00Z', score: 0, place: 3, ratingHidden: false }),
    ).toBe('Joined 26 Nov 2026, 09:00 UTC · 0 points · Place 3')
  })

  it('omits the place while the rating is hidden', () => {
    expect(standingSummary({ score: 120, place: 3, ratingHidden: true })).toBe('120 points')
  })

  it('renders nothing when the server publishes no own facts', () => {
    expect(standingSummary({ ratingHidden: false })).toBe('')
    expect(standingSummary({ score: null, place: null, ratingHidden: false })).toBe('')
  })
})

describe('uniqueBoards', () => {
  it('keeps the server order and one row per board', () => {
    const second = { ...baseBoard, uuid: 'board-2', name: 'Second' }
    const items = uniqueBoards([baseBoard, second, { ...baseBoard, joined: true }])

    expect(items.map((board) => board.uuid)).toEqual(['board-1', 'board-2'])
    // The first occurrence wins: a joined/public overlap must not be re-listed.
    expect(items[0].joined).toBe(false)
  })
})
