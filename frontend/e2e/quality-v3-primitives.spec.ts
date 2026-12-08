import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

// Isolated production-component specimen, not proof of backend domain behavior.
test('v3 production primitives: both themes, reflow, control contrast and keyboard overlays', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'This case measures all three viewport widths explicitly')
  const evidence = process.env.E2E_V3_EVIDENCE ? resolve(process.env.E2E_V3_EVIDENCE, 'specimen') : null
  if (evidence) await mkdir(evidence, { recursive: true })
  await page.goto('/fixtures/quality-v3/index.html')
  await expect(page.getByRole('heading', { name: 'Production-component specimen' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  for (const theme of ['industrial', 'graphite']) {
    await page.evaluate((id) => { document.documentElement.dataset.theme = id }, theme)
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const contrast = await page.evaluate(() => {
        const rgb = (color: string) => {
          const probe = document.createElement('span')
          probe.style.color = color
          document.body.append(probe)
          const value = getComputedStyle(probe).color.match(/[\d.]+/g)!.slice(0, 3).map(Number)
          probe.remove()
          return value
        }
        const luminance = (values: number[]) => values.map((value) => {
          const c = value / 255
          return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4
        }).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index]!, 0)
        const ratio = (a: string, b: string) => {
          const x = luminance(rgb(a)); const y = luminance(rgb(b))
          return (Math.max(x, y) + .05) / (Math.min(x, y) + .05)
        }
        const style = getComputedStyle(document.documentElement)
        const pairs = [
          ['foreground', 'background'], ['muted-foreground', 'background'],
          ['primary-foreground', 'primary'], ['foreground', 'field'],
          ['status-error-ink', 'status-error-surface'], ['status-success-ink', 'status-success-surface'],
          ['status-attention-ink', 'status-attention-surface'],
        ].map(([ink, surface]) => ({ ink, surface, ratio: ratio(style.getPropertyValue(`--${ink}`), style.getPropertyValue(`--${surface}`)) }))
        const field = getComputedStyle(document.getElementById('normal')!)
        return {
          text: pairs, fieldBoundary: ratio(field.borderTopColor, field.backgroundColor),
          ringOnCanvas: ratio(style.getPropertyValue('--ring'), style.getPropertyValue('--background')),
        }
      })
      for (const pair of contrast.text) expect(pair.ratio, `${theme}: ${pair.ink}/${pair.surface}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast.fieldBoundary, `${theme}: input boundary`).toBeGreaterThanOrEqual(3)
      expect(contrast.ringOnCanvas, `${theme}: keyboard focus`).toBeGreaterThanOrEqual(3)
      if (evidence) await page.screenshot({ path: `${evidence}/${theme}-${width}-normal.png`, fullPage: true })
      await page.locator('#normal').focus()
      await expect(page.locator('#normal')).toBeFocused()
      await expect.poll(() => page.locator('#normal').evaluate((element) => {
        const style = getComputedStyle(element)
        // The installed primitive uses a visible ring, not only CSS outline.
        return style.outlineStyle !== 'none' || style.boxShadow !== 'none'
      })).toBe(true)
      if (evidence) await page.screenshot({ path: `${evidence}/${theme}-${width}-focus.png` })
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = page.getByRole('button', { name: 'Row actions', exact: true })
  await menu.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()
  const dialog = page.getByRole('button', { name: 'Open dialog', exact: true })
  await dialog.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByLabel('Dialog input').fill('Local test draft')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(dialog).toBeFocused()
})
