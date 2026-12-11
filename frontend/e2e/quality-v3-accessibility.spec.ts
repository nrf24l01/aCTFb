import { expect, test } from '@playwright/test'
import { assertAccessible } from './lib/accessibility'

test.skip(!process.env.E2E_AXE_PATH, 'Requires the pinned test-only axe-core script')
test('production components pass automated accessibility checks in both themes and narrow layouts', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'Measures explicit viewport widths')
  await page.goto('/fixtures/quality-v3/index.html')
  await expect(page.getByRole('heading', { name: 'Production-component specimen' })).toBeVisible()
  for (const theme of ['industrial', 'graphite']) {
    await page.evaluate((id) => { document.documentElement.dataset.theme = id }, theme)
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await assertAccessible(page)
    }
  }
})

test('public sign-in and incomplete verification link have accessible recovery states', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'Public route accessibility smoke')
  for (const path of ['/sign-in', '/confirm-email']) {
    await page.goto(path)
    await expect(page.locator('h1')).toBeVisible()
    await assertAccessible(page)
  }
})
