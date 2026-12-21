import { translate } from '@/shared/i18n'
import type { AdminTask } from '@/shared/types/api'

/** Same shape as `useI18n().t`, including the plural choice argument. */
type Translate = (key: string, params?: Record<string, unknown>, plural?: number) => string

/**
 * Studio task-list presentation helpers.
 *
 * The admin task contract only exposes a title search plus `limit`/`offset`; it
 * has no category or publication-state filter. The section therefore reads
 * every real server page once and composes the organizer's search, category and
 * publication filters over that authoritative, server-ordered set. Nothing here
 * invents tasks, reorders them or drops a row behind a filter that the UI does
 * not show.
 */

/** Publication-state filter as the organizer sees it. */
export type StudioTaskPublicationFilter = 'ALL' | 'PUBLISHED' | 'DRAFT'

export interface StudioTaskFilters {
  /** Server-side title search term. */
  query: string
  /** Exact category match; empty means every category. */
  category: string
  publication: StudioTaskPublicationFilter
}

/** Client-side page size for the already-authorized task set. */
export const STUDIO_TASK_PAGE_SIZE = 50
/** One server page while walking the module's tasks. */
export const STUDIO_TASK_WALK_LIMIT = 100
/** Hard stop so a pathological module cannot loop forever. */
export const STUDIO_TASK_MAX_PAGES = 50

export function studioTaskFilters(): StudioTaskFilters {
  return { query: '', category: '', publication: 'ALL' }
}

export function studioTaskFiltersActive(filters: StudioTaskFilters): boolean {
  return filters.query.trim() !== '' || filters.category !== '' || filters.publication !== 'ALL'
}

/** Categories in server order, without duplicates or blank values. */
export function studioTaskCategories(tasks: AdminTask[]): string[] {
  const seen: string[] = []
  for (const task of tasks) {
    if (task.category === '' || seen.includes(task.category)) continue
    seen.push(task.category)
  }
  return seen
}

export function filterStudioTasks(tasks: AdminTask[], filters: StudioTaskFilters): AdminTask[] {
  const query = filters.query.trim().toLowerCase()
  return tasks.filter((task) => {
    if (query !== '' && !task.title.toLowerCase().includes(query)) return false
    if (filters.category !== '' && task.category !== filters.category) return false
    if (filters.publication === 'PUBLISHED' && !task.visible) return false
    if (filters.publication === 'DRAFT' && task.visible) return false
    return true
  })
}

export interface StudioTaskPage {
  items: AdminTask[]
  page: number
  pageCount: number
  total: number
  /** 1-based index of the first visible row, 0 when the page is empty. */
  first: number
  last: number
}

export function studioTaskPage(
  tasks: AdminTask[],
  page: number,
  pageSize: number = STUDIO_TASK_PAGE_SIZE,
): StudioTaskPage {
  const total = tasks.length
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(Math.max(1, Math.trunc(page) || 1), pageCount)
  const items = tasks.slice((current - 1) * pageSize, current * pageSize)
  const first = items.length === 0 ? 0 : (current - 1) * pageSize + 1
  return { items, page: current, pageCount, total, first, last: first === 0 ? 0 : first + items.length - 1 }
}

export function studioTaskPublication(
  task: { visible: boolean },
  t: Translate = translate,
): { label: string } {
  return { label: task.visible ? t('studio.taskList.published') : t('studio.taskList.draft') }
}

export function studioTaskPublicationFilterLabel(
  value: StudioTaskPublicationFilter,
  t: Translate = translate,
): string {
  switch (value) {
    case 'PUBLISHED':
      return t('studio.taskList.published')
    case 'DRAFT':
      return t('studio.taskList.draft')
    default:
      return t('studio.taskList.allStates')
  }
}

export function studioTaskPointsLabel(points: number, t: Translate = translate): string {
  return t('studio.taskList.points', { count: points }, points)
}

/** Mobile second line: category, points and publication state. */
export function studioTaskMeta(task: AdminTask, t: Translate = translate): string {
  return [task.category, studioTaskPointsLabel(task.points, t), studioTaskPublication(task, t).label]
    .filter((part) => part !== '')
    .join(' · ')
}

export function studioTaskResultLabel(filtered: number, total: number, t: Translate = translate): string {
  if (total === 0) return t('studio.taskList.noTasks')
  if (filtered === total) return t('studio.taskList.totalTasks', { count: total }, total)
  return t('studio.taskList.filteredTasks', { filtered, total }, total)
}

export function studioTaskEditPath(boardUuid: string, moduleUuid: string, taskUuid: string): string {
  return `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${taskUuid}/edit`
}
