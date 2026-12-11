import { expect, type Page } from '@playwright/test'

/** Test-only axe runner; no runtime dependency or public script is shipped. */
export async function assertAccessible(page: Page) {
  const path = process.env.E2E_AXE_PATH
  if (!path) throw new Error('Set E2E_AXE_PATH to the pinned local axe-core test script.')
  await page.addScriptTag({ path })
  const failures = await page.evaluate(async () => {
    const axe = (window as unknown as {
      axe: { run: (root: Document, options: unknown) => Promise<{
        violations: Array<{ id: string; impact: string; nodes: Array<{ target: unknown }> }>
      }> }
    }).axe
    const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } })
    // Targets/rule IDs only. Never persist HTML, form values or evidence bodies.
    return result.violations.map(({ id, impact, nodes }) => ({ id, impact, targets: nodes.map((node) => node.target) }))
  })
  expect(failures, 'Automated WCAG smoke findings (not certification)').toEqual([])
}
