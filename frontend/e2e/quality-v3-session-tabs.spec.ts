import { expect, test } from '@playwright/test'
import { assertAccessible } from './lib/accessibility'
import { signInWithCooldown } from './lib/signIn'

test.skip(process.env.ACTFB_REDESIGN_E2E !== '1', 'Requires the disposable real backend')
test.use({ trace: 'off', video: 'off' })

test('real tabs serialize rotating refreshes and purge dirty private pages on remote logout', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'chromium', 'Same-context browser-session journey')
  await signInWithCooldown(page, process.env.E2E_ADMIN_USERNAME!, process.env.E2E_ADMIN_PASSWORD!)
  const second = await context.newPage()
  await second.goto('/admin/site')
  await expect(second.getByRole('heading', { name: 'Site', exact: true })).toBeVisible()
  if (process.env.E2E_AXE_PATH) await assertAccessible(second)
  await second.locator('#site-title').fill('Private unsaved tab-local draft')
  const refresh = async (target: typeof page) => target.evaluate(async () => {
    const path = '/src/shared/api/client.ts'
    const client = await import(/* @vite-ignore */ path)
    return Boolean((await client.refreshAccessToken())?.accessToken)
  })
  expect(await Promise.all([refresh(page), refresh(second)])).toEqual([true, true])
  await second.getByRole('button', { name: 'Account menu' }).click()
  await second.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
  const discard = second.getByRole('dialog', { name: 'Discard changes and sign out?' })
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(second.locator('#site-title')).toHaveValue('Private unsaved tab-local draft')
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
  // Privacy wins over unsaved-work recovery after remote sign-out.
  await expect(second.locator('#site-title')).toHaveCount(0)
  await expect(second).toHaveURL(/\/sign-in/)
  expect(await second.evaluate(() =>
    Object.values(localStorage).some((value) => String(value).includes('Private unsaved tab-local draft')),
  )).toBe(false)
  await second.close()
})
