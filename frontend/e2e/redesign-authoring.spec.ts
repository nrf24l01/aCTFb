import { expect, test, type APIRequestContext } from '@playwright/test'
import { mkdir, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * Real-backend gate for the dedicated board/module authoring pages.
 *
 * The P2–P4 journey spec covers participant and task authoring; this spec proves
 * that the two extracted board/module editors really create and update records
 * through the documented admin API, and that their dirty guard works on the
 * same route. No API mocking, no interception, opt-in only.
 */
test.skip(
  process.env.ACTFB_REDESIGN_E2E !== '1' ||
    !process.env.E2E_API_URL ||
    !process.env.E2E_BASE_URL ||
    !process.env.E2E_ADMIN_USERNAME ||
    !process.env.E2E_ADMIN_PASSWORD,
  'Requires ACTFB_REDESIGN_E2E=1 and the real backend/admin environment',
)
test.use({ trace: 'off', video: 'off', actionTimeout: 20_000, navigationTimeout: 30_000 })
const api = process.env.E2E_API_URL!
const evidence = resolve(process.env.E2E_REDESIGN_EVIDENCE || '../artifacts/redesign-p2-p4')

async function call(request: APIRequestContext, path: string, token: string) {
  const response = await request.fetch(`${api}${path}`, { headers: { Authorization: `Bearer ${token}` } })
  expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
  return response.json()
}

test('dedicated board and module editors create, update and guard real records', async (
  { page, request },
  info,
) => {
  test.setTimeout(180_000)
  test.skip(info.project.name !== 'chromium', 'Desktop authoring gate')
  const suffix = Date.now().toString(36)
  const login = await request.post(`${api}/auth/login`, {
    data: { username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD },
  })
  expect(login.ok()).toBe(true)
  const token = (await login.json()).accessToken as string

  await mkdir(evidence, { recursive: true })
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(process.env.E2E_ADMIN_USERNAME!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/boards$/)

  // ---- Board: create through the real form -------------------------------
  await page.goto('/admin/boards/new')
  await expect(page.getByRole('heading', { level: 1, name: 'Create board', exact: true })).toBeVisible()
  const boardName = `Authoring board ${suffix}`
  await page.getByLabel('Name', { exact: true }).fill(boardName)
  await page.getByRole('button', { name: 'Create board', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Edit board', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/admin\/boards\/[0-9a-f-]+\/settings$/)
  const boardUuid = new URL(page.url()).pathname.split('/')[3]!
  const createdBoard = await call(request, `/admin/boards/${boardUuid}`, token)
  expect(createdBoard.name).toBe(boardName)
  expect(createdBoard.slug.length).toBeGreaterThan(0)

  // ---- Board: edit + save -------------------------------------------------
  const renamed = `${boardName} renamed`
  await page.getByLabel('Name', { exact: true }).fill(renamed)
  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByText('Changes saved', { exact: true })).toBeVisible()
  expect((await call(request, `/admin/boards/${boardUuid}`, token)).name).toBe(renamed)
  await page.screenshot({ path: `${evidence}/authoring-board-1440.png` })
  expect((await stat(`${evidence}/authoring-board-1440.png`)).size).toBeGreaterThan(6_000)

  // ---- Module: create through the real form ------------------------------
  await page.goto(`/admin/boards/${boardUuid}/modules/new`)
  await expect(page.getByRole('heading', { level: 1, name: 'Create module', exact: true })).toBeVisible()
  const moduleName = `Authoring module ${suffix}`
  await page.getByLabel('Name', { exact: true }).fill(moduleName)
  await page.getByRole('button', { name: 'Create module', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Edit module', exact: true })).toBeVisible()
  const moduleUuid = new URL(page.url()).pathname.split('/')[5]!
  const modules = await call(request, `/admin/boards/${boardUuid}/modules?limit=100`, token)
  const createdModule = modules.items.find((entry: { uuid: string }) => entry.uuid === moduleUuid)
  expect(createdModule?.name).toBe(moduleName)

  // ---- Module: dirty guard on the same route + real update ---------------
  await page.getByLabel('Name', { exact: true }).fill(`${moduleName} draft`)
  await page.getByRole('link', { name: /Back to content|Back to board/ }).first().click()
  const discard = page.getByRole('dialog').filter({ hasText: 'Discard module changes?' })
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(`${moduleName} draft`)
  await expect(page).toHaveURL(/\/modules\/[0-9a-f-]+\/edit$/)

  await page.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(page.getByText('Changes saved', { exact: true })).toBeVisible()
  const updatedModules = await call(request, `/admin/boards/${boardUuid}/modules?limit=100`, token)
  expect(
    updatedModules.items.find((entry: { uuid: string }) => entry.uuid === moduleUuid).name,
  ).toBe(`${moduleName} draft`)
  await page.screenshot({ path: `${evidence}/authoring-module-1440.png` })
  expect((await stat(`${evidence}/authoring-module-1440.png`)).size).toBeGreaterThan(6_000)

  // ---- The module shows up in Studio content -----------------------------
  await page.goto(`/admin/boards/${boardUuid}?section=content&module=${moduleUuid}`)
  await expect(page.getByRole('heading', { level: 1, name: renamed, exact: true })).toBeVisible()
  await expect(page.locator('nav[aria-label="Modules"]')).toContainText(`${moduleName} draft`)
})
/**
 * Contract smoke for the migrated operator screens. It does not perform CRUD:
 * it proves each page really loads its data from this backend (populated,
 * legitimately empty, or an explicit disabled/forbidden state) instead of
 * failing on a drifted field, and that none of them overflow at 1440 or 390.
 */
test('operator pages render real backend state', async ({ page }, info) => {
  test.setTimeout(180_000)
  test.skip(info.project.name !== 'chromium', 'Desktop operator gate')
  const consoleErrors: string[] = []
  page.on('pageerror', (error) => consoleErrors.push(error.message))

  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(process.env.E2E_ADMIN_USERNAME!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/boards$/)
  // Probes run outside the browser session so they cannot alter it.
  const login = await page.request.post(`${api}/auth/login`, {
    data: { username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD },
  })
  expect(login.ok()).toBe(true)
  const token = (await login.json()).accessToken as string

  // Each page's expectation is derived from the live deployment rather than a
// hardcoded profile: an adapter that is mounted answers 200 and must render its
// real data, an unmounted one answers 404 (no fake success) and must show that
// real state instead of a fabricated empty list.
  const pages = [
    { path: '/admin/users', heading: 'Users', probe: '/admin/users?limit=5' },
    { path: '/admin/access-groups', heading: 'Access groups', probe: '/admin/access-groups?limit=5' },
    { path: '/admin/integrations', heading: 'Integrations', probe: '/admin/integrations?limit=5' },
    { path: '/admin/instances', heading: 'Instances', probe: '/admin/instances?limit=5' },
    { path: '/admin/plugins', heading: 'Plugins', probe: '/admin/plugins?limit=5' },
    { path: '/admin/templates', heading: 'Deployment templates', probe: '/admin/deployment-templates?limit=5' },
    { path: '/admin/site', heading: 'Site', probe: '/admin/site' },
  ]
  for (const entry of pages) {
    const probe = await page.request.get(`${api}${entry.probe}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const enabled = probe.ok()
    await page.goto(entry.path)
    await expect(
      page.getByRole('heading', { level: 1, name: entry.heading, exact: true }),
      `${entry.path} must render its real page`,
    ).toBeVisible()
    const loadError = page.getByText(/Could not (load|list)/)
    if (enabled) {
      await expect(loadError, `${entry.path} must load its real data`).toHaveCount(0)
    } else {
      // Truthful absence or a real backend refusal: the page reports it and never
      // shows a fake empty collection.
      await expect(loadError).toHaveCount(1)
      await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${entry.path} overflows at ${width}px`,
      ).toBe(true)
    }
  }
  expect(consoleErrors, 'operator pages must not throw unhandled errors').toEqual([])
})
