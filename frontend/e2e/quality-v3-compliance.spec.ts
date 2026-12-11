import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

test('tablet navigation and writing canvas meet v3 requirements', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'Measures explicit viewport widths')
  // Synthetic authorized context solely to render the real header. This is
  // component geometry evidence, not proof of API authorization/business state.
  await page.route('**/api/v2/boards**', async (route) => {
    const url = new URL(route.request().url())
    const board = { uuid: 'specimen', name: 'Board', joined: true, rating: { visibility: 'PUBLIC' } }
    const body = url.pathname.endsWith('/modules')
      ? { items: [{ uuid: 'specimen', name: 'Module', type: 'TASKS' }], total: 1 }
      : url.pathname.endsWith('/boards') ? { items: [board], total: 1 } : board
    await route.fulfill({ json: body })
  })
  await page.goto('/fixtures/quality-v3/index.html?compliance')
  const evidence = process.env.E2E_V3_EVIDENCE
    ? resolve(process.env.E2E_V3_EVIDENCE, 'compliance-recheck') : null
  if (evidence) await mkdir(evidence, { recursive: true })
  const section = page.getByRole('region', { name: 'UI compliance specimens' })
  for (const width of [768, 900, 1023, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(section.getByRole('link', { name: 'Scoreboard', exact: true })).toBeVisible()
  }
  for (const [width, minimum] of [[390, 240], [1440, 320]] as const) {
    await page.setViewportSize({ width, height: 900 })
    const editor = section.locator('.ProseMirror')
    await expect(editor).toBeVisible()
    expect((await editor.boundingBox())!.height).toBeGreaterThanOrEqual(minimum)
    await section.getByRole('button', { name: 'Source mode' }).click()
    expect((await section.locator('.markdown-editor-source').boundingBox())!.height)
      .toBeGreaterThanOrEqual(minimum)
    await section.getByRole('button', { name: 'Visual mode' }).click()
    if (evidence) await section.screenshot({ path: resolve(evidence, `editor-${width}.png`) })
  }
})

// Isolated production-renderer checks in real Chromium, not backend integration.
test('authored ordered-list numbering survives real browser sanitization', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'Browser renderer is independent of viewport')
  await page.goto('/fixtures/quality-v3/index.html')
  const result = await page.evaluate(async () => {
    const modulePath = '/src/shared/lib/markdown.ts'
    const { renderMarkdown, sanitizeMarkdownHtml } = await import(/* @vite-ignore */ modulePath)
    const host = document.createElement('div')
    host.innerHTML = renderMarkdown('Introduction.\n\n7. Seventh step\n8. Eighth step')
    const start = host.querySelector('ol')?.getAttribute('start')
    const crafted = document.createElement('div')
    crafted.innerHTML = sanitizeMarkdownHtml(
      '<ol start="7"><li>Safe</li></ol><p start="8">No list</p><ol start="bad"><li>Invalid</li></ol>',
    )
    return {
      start,
      safe: crafted.querySelector('ol')?.getAttribute('start'),
      invalid: crafted.querySelectorAll('ol')[1]?.getAttribute('start'),
      other: crafted.querySelector('p')?.getAttribute('start'),
    }
  })
  expect(result).toEqual({ start: '7', safe: '7', invalid: null, other: null })
})
