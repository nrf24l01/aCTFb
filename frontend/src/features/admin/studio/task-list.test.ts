import { describe, expect, it } from 'vitest'
import {
  STUDIO_TASK_PAGE_SIZE,
  filterStudioTasks,
  studioTaskCategories,
  studioTaskEditPath,
  studioTaskFilters,
  studioTaskFiltersActive,
  studioTaskMeta,
  studioTaskPage,
  studioTaskPointsLabel,
  studioTaskPublication,
  studioTaskPublicationFilterLabel,
  studioTaskResultLabel,
} from '@/features/admin/studio/task-list'
import type { AdminTask } from '@/shared/types/api'

const boardUuid = '11111111-1111-4111-8111-111111111111'
const moduleUuid = '33333333-3333-4333-8333-333333333333'

function task(overrides: Partial<AdminTask> = {}): AdminTask {
  return {
    uuid: '44444444-4444-4444-8444-444444444444',
    moduleUuid,
    type: 'FLAG',
    title: 'Basic SELECT',
    category: 'web',
    description: '',
    points: 50,
    status: 'AVAILABLE',
    solved: false,
    instanceRequired: false,
    attachments: [],
    submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
    instance: { required: false, status: 'NOT_CREATED', canStart: false },
    visible: true,
    answerConfiguration: { configured: true, acceptedAnswersCount: 2 },
    instanceConfig: { enabled: false },
    ...overrides,
  }
}

describe('studio task filters', () => {
  const tasks = [
    task({ uuid: 'a', title: 'SQL injection', category: 'web', points: 100 }),
    task({ uuid: 'b', title: 'Buffer overflow', category: 'pwn', points: 250, visible: false }),
    task({ uuid: 'c', title: 'SQL quoting', category: 'web', points: 50 }),
  ]

  it('starts with no active filter and an unfiltered list', () => {
    const filters = studioTaskFilters()
    expect(studioTaskFiltersActive(filters)).toBe(false)
    expect(filterStudioTasks(tasks, filters).map((entry) => entry.uuid)).toEqual(['a', 'b', 'c'])
  })

  it('composes title search, category and publication state without reordering', () => {
    const filters = { ...studioTaskFilters(), query: 'sql', category: 'web', publication: 'PUBLISHED' as const }
    expect(studioTaskFiltersActive(filters)).toBe(true)
    expect(filterStudioTasks(tasks, filters).map((entry) => entry.uuid)).toEqual(['a', 'c'])

    expect(
      filterStudioTasks(tasks, { ...filters, publication: 'DRAFT' }).map((entry) => entry.uuid),
    ).toEqual([])
    expect(filterStudioTasks(tasks, { ...filters, category: 'pwn' })).toEqual([])
  })

  it('searches case-insensitively and ignores surrounding whitespace', () => {
    const filters = { ...studioTaskFilters(), query: '  OVERFLOW ' }
    expect(filterStudioTasks(tasks, filters).map((entry) => entry.uuid)).toEqual(['b'])
  })

  it('keeps server category order and skips tasks without a category', () => {
    expect(studioTaskCategories([...tasks, task({ uuid: 'd', category: '' })])).toEqual(['web', 'pwn'])
    expect(studioTaskCategories([])).toEqual([])
  })

  it('never filters a blank category away when the category is empty', () => {
    const blank = task({ uuid: 'd', category: '' })
    expect(filterStudioTasks([blank], studioTaskFilters())).toEqual([blank])
  })
})

describe('studio task pagination', () => {
  const tasks = Array.from({ length: 120 }, (_, index) =>
    task({ uuid: `task-${index}`, title: `Task ${index}` }),
  )

  it('slices the authoritative set with stable page bounds', () => {
    expect(STUDIO_TASK_PAGE_SIZE).toBe(50)
    const first = studioTaskPage(tasks, 1)
    expect(first.items).toHaveLength(50)
    expect(first.items[0].uuid).toBe('task-0')
    expect(first).toMatchObject({ page: 1, pageCount: 3, total: 120, first: 1, last: 50 })

    const third = studioTaskPage(tasks, 3)
    expect(third.items).toHaveLength(20)
    expect(third).toMatchObject({ page: 3, first: 101, last: 120 })
  })

  it('clamps an out-of-range page instead of showing an empty page', () => {
    expect(studioTaskPage(tasks, 9).page).toBe(3)
    expect(studioTaskPage(tasks, 0).page).toBe(1)
  })

  it('reports one empty page for an empty set', () => {
    expect(studioTaskPage([], 1)).toMatchObject({
      items: [], page: 1, pageCount: 1, total: 0, first: 0, last: 0,
    })
  })
})

describe('studio task labels', () => {
  it('maps publication state to a human label without raw enums', () => {
    expect(studioTaskPublication({ visible: true }).label).toBe('Published')
    expect(studioTaskPublication({ visible: false }).label).toBe('Draft')
    expect(studioTaskPublicationFilterLabel('ALL')).toBe('All states')
    expect(studioTaskPublicationFilterLabel('PUBLISHED')).toBe('Published')
    expect(studioTaskPublicationFilterLabel('DRAFT')).toBe('Draft')
  })

  it('formats points with a real singular/plural label', () => {
    expect(studioTaskPointsLabel(50)).toBe('50 points')
    expect(studioTaskPointsLabel(1)).toBe('1 point')
    expect(studioTaskPointsLabel(0)).toBe('0 points')
  })

  it('builds a second line from category, points and publication state', () => {
    expect(studioTaskMeta(task())).toBe('web · 50 points · Published')
    expect(studioTaskMeta(task({ category: '', visible: false }))).toBe('50 points · Draft')
  })

  it('describes filtered and unfiltered result counts truthfully', () => {
    expect(studioTaskResultLabel(12, 80)).toBe('12 of 80 tasks')
    expect(studioTaskResultLabel(80, 80)).toBe('80 tasks')
    expect(studioTaskResultLabel(1, 1)).toBe('1 task')
    expect(studioTaskResultLabel(0, 0)).toBe('No tasks')
  })

  it('keeps the canonical editor route contract', () => {
    expect(studioTaskEditPath(boardUuid, moduleUuid, 'task-1')).toBe(
      `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/task-1/edit`,
    )
  })
})
