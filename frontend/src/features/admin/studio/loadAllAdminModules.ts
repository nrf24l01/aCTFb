import { boardsApi } from '@/features/boards/api/boards'
import type { AdminModule, Page } from '@/shared/types/api'

/**
 * Reads every admin module page so a module on a later page still resolves.
 *
 * The admin module list is paginated and there is no single-module admin read,
 * so a page that must resolve one exact module walks the real pages instead of
 * inventing an endpoint or assuming the first page holds it.
 */
export async function loadAllAdminModules(boardUuid: string): Promise<AdminModule[]> {
  const items: AdminModule[] = []
  const limit = 100
  let offset = 0
  for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
    const page: Page<AdminModule> = await boardsApi.listAdminModules(boardUuid, { limit, offset })
    items.push(...page.items)
    offset += page.items.length
    if (page.items.length === 0 || offset >= page.total) break
  }
  return items
}
