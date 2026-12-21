import { translate } from '@/shared/i18n'
import type { TaskListItem } from '@/shared/types/api'

/** Same shape as `useI18n().t`. */
type Translate = (key: string, params?: Record<string, unknown>) => string

/**
 * One rendered category section. `category` keeps the raw server value (an
 * empty string means the task has no category) and `label` is the only place
 * the fallback text is applied.
 */
export interface TaskCategoryGroup {
  category: string
  label: string
  tasks: TaskListItem[]
}

function isUncategorized(category: string): boolean {
  return category.trim() === ''
}

/**
 * Groups the authorized task page in the order the server returned it:
 * categories appear at their first-seen position and tasks keep their
 * server order inside that category. No title parsing or label sorting.
 */
export function groupTasksByCategory(
  tasks: TaskListItem[],
  t: Translate = translate,
): TaskCategoryGroup[] {
  const groups = new Map<string, TaskCategoryGroup>()

  for (const task of tasks) {
    const category = task.category ?? ''
    const key = isUncategorized(category) ? '' : category
    let group = groups.get(key)
    if (!group) {
      group = {
        category: key,
        label: key === '' ? t('boards.uncategorized') : key,
        tasks: [],
      }
      groups.set(key, group)
    }
    group.tasks.push(task)
  }

  return [...groups.values()]
}

/**
 * Local search over the already-authorized, already-loaded page. The task list
 * endpoint has no query parameter, so this never claims to search unloaded
 * tasks; the page labels partial results instead.
 */
export function searchTasks(tasks: TaskListItem[], query: string): TaskListItem[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return tasks

  return tasks.filter((task) => {
    const title = task.title.toLowerCase()
    const category = (task.category ?? '').toLowerCase()
    return title.includes(needle) || category.includes(needle)
  })
}
