import { expect, test } from '@playwright/test'
import { assertAccessible } from './lib/accessibility'
import { signInWithCooldown } from './lib/signIn'

test.skip(process.env.ACTFB_REDESIGN_E2E !== '1', 'Requires the disposable real backend')
test.use({ trace: 'off', video: 'off' })

test('real mobile users and YAML editor remain readable, keyboard-operable and accessible', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium', 'Measures explicit phone geometry')
  await signInWithCooldown(page, process.env.E2E_ADMIN_USERNAME!, process.env.E2E_ADMIN_PASSWORD!)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/admin/users')
  const users = page.locator('[data-slot="users-compact"]')
  await expect(users).toBeVisible()
  await expect(users.locator('li').first()).toBeVisible()
  await expect(page.locator('[data-slot="table-container"]')).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  if (process.env.E2E_AXE_PATH) await assertAccessible(page)

  const uuid = await page.evaluate(async () => {
    const path = '/src/features/templates/api.ts'
    return (await (await import(/* @vite-ignore */ path)).templatesApi.create()).uuid as string
  })
  await page.goto(`/admin/templates/${uuid}`)
  const yaml = page.getByRole('textbox', { name: 'Template manifest YAML' })
  await expect(yaml).toBeVisible()
  if (process.env.E2E_AXE_PATH) await assertAccessible(page)
  await yaml.fill(Array.from({ length: 40 }, (_, index) => `key_${index}: value`).join('\n'))
  await expect(page.locator('[data-slot="yaml-line-numbers"]')).toContainText('40')
  await yaml.evaluate((element) => { element.scrollTop = 100; element.dispatchEvent(new Event('scroll')) })
  expect(await page.locator('[data-slot="yaml-line-numbers"]').evaluate((element) => element.scrollTop)).toBe(100)
  await yaml.press('Tab')
  await expect(yaml).not.toBeFocused()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})
