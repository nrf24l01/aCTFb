import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * V4 §8 Studio toolbar: the task search is its own full-width row on phones
 * and must never collapse into a ~54px sliver next to the filter controls.
 */
const source = () => readFileSync(resolve(process.cwd(), 'src/features/admin/components/AdminModuleSection.vue'), 'utf8')

describe('Studio task toolbar layout', () => {
  it('gives the search a full-width row on mobile with filters separated below', () => {
    const s = source()
    expect(s).toMatch(/class="flex flex-col gap-2 border-b border-border px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center"/)
    expect(s).toMatch(/class="relative w-full sm:max-w-xs"/)
    // The filters group stays a separate compact row on phones.
    expect(s).toMatch(/class="flex flex-wrap items-center gap-2"/)
  })
})
