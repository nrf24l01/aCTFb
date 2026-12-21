import { boardsApi } from '@/features/boards/api/boards'
import type { AdminModule, Page } from '@/shared/types/api'

export interface AllAdminModules {
  items: AdminModule[]
  /** Total from the last page read; `items.length < total` means the walk was cut short. */
  total: number
}

/**
 * Reads every admin module page so a module on a later page still resolves.
 *
 * The admin module list is paginated and there is no single-module admin read,
 * so a page that must resolve one exact module walks the real pages instead of
 * inventing an endpoint or assuming the first page holds it.
 *
 * `resume` continues a walk whose first page was already fetched (the board
 * page loads page one next to the board itself); without it the walk starts at
 * offset 0. The 50-page cap bounds a broken pagination response; callers that
 * must not silently show a partial list compare `items.length` against
 * `total`.
 */
export async function loadAllAdminModules(
  boardUuid: string,
  options: { resume?: Page<AdminModule> } = {},
): Promise<AllAdminModules> {
  const items: AdminModule[] = [...(options.resume?.items ?? [])]
  let offset = options.resume ? options.resume.items.length : 0
  let total = options.resume?.total ?? Number.POSITIVE_INFINITY
  for (let pageIndex = 0; pageIndex < 50 && offset < total; pageIndex += 1) {
    const page: Page<AdminModule> = await boardsApi.listAdminModules(boardUuid, { limit: 100, offset })
    items.push(...page.items)
    offset += page.items.length
    total = page.total
    if (page.items.length === 0) break
  }
  return { items, total }
}
