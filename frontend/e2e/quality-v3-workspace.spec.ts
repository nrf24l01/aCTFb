import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loginRequest, signInWithCooldown } from './lib/signIn'

test.skip(process.env.ACTFB_REDESIGN_E2E !== '1', 'Requires a disposable real backend')
test.use({ trace: 'off', video: 'off', actionTimeout: 20000, navigationTimeout: 30000 })
const api = process.env.E2E_API_URL!
const evidence = resolve(process.env.E2E_V3_EVIDENCE || '../artifacts/quality-v3')
async function call(request: APIRequestContext, path: string, token: string, data?: unknown) {
  const response = path === '/auth/login' ? await loginRequest(request, api + path, data) : await request.fetch(api + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data,
  })
  expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
  return response.status() === 204 ? undefined : response.json()
}
async function signIn(page: Page, username: string, password: string) {
  await signInWithCooldown(page, username, password)
}

test('v3 real modal/standalone, 20 stable cycles, canonical verdicts and dense Studio', async ({ page, request, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Measures all reference widths explicitly')
  test.setTimeout(240000)
  const suffix = Date.now().toString(36)
  const username = `v3_${suffix}`
  const password = `Local-${crypto.randomUUID()}!`
  const flag = `flag{${crypto.randomUUID()}}`
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  await call(request, '/admin/users', admin.accessToken, {
    username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
  })
  const learner = await call(request, '/auth/login', '', { username, password })
  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: 'V3 Web security', slug: `v3-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })
  const modules: Array<{ uuid: string; tasks: Array<{ uuid: string; title: string }> }> = []
  for (const count of [80, 150]) {
    const module = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
      name: `Web exploitation ${count}`, description: 'Explore a category and solve a challenge.',
      type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: modules.length,
    })
    const tasks = []
    for (let i = 0; i < count; i++) tasks.push(await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
      title: `Challenge ${String(i + 1).padStart(3, '0')}`,
      category: ['SQL injection', 'Templates', 'Cross-site scripting', 'Authentication', 'Access control', 'HTTP'][Math.floor(i / 25) % 6],
      type: 'FLAG', description: 'Inspect the trust boundary.\n\n```sql\nSELECT name FROM tasks WHERE visible = true;\n```',
      points: 50, visible: true, acceptedAnswers: [flag],
      submission: { mode: 'TEXT', checker: 'AUTOMATIC' }, instance: { enabled: false },
    }))
    modules.push({ uuid: module.uuid, tasks })
  }
  const manualModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Written reports', type: 'TASKS', allowedTaskTypes: ['MANUAL'], enabled: true, order: 2,
  })
  const manualTask = await call(request, `/admin/boards/${board.uuid}/modules/${manualModule.uuid}/tasks`, admin.accessToken, {
    title: 'Explain the trust boundary', category: 'Reports', type: 'MANUAL',
    description: 'Explain the authorization boundary in your own words.', points: 100, visible: true,
    submission: { mode: 'TEXT', checker: 'MANUAL' }, instance: { enabled: false },
  })
  await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: learner.user.uuid })
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })
  await mkdir(evidence, { recursive: true })
  const measurements: unknown[] = []
  const first = modules[0]!
  const root = `/boards/${board.uuid}/modules/${first.uuid}`
  await signIn(page, username, password)
  await page.goto(root)
  await expect(page.locator('[data-task-uuid]')).toHaveCount(80)
  for (const width of [320, 390, 768, 1024, 1280, 1440, 1920, 2560, 3840]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 1000 })
    const geometry = await page.locator('.module-task-grid').first().evaluate((element) => {
      const card = element.firstElementChild!.getBoundingClientRect()
      return {
        columns: getComputedStyle(element).gridTemplateColumns.split(' ').length,
        cardWidth: card.width, cardHeight: card.height,
        categoryY: document.querySelector('.module-task-group__heading')!.getBoundingClientRect().top,
        documentOverflow: document.documentElement.scrollWidth > innerWidth,
      }
    })
    expect(geometry.documentOverflow).toBe(false)
    if (width === 1440) {
      expect(geometry.categoryY).toBeLessThanOrEqual(230)
      expect(geometry.columns).toBeGreaterThanOrEqual(4)
      expect(geometry.columns).toBeLessThanOrEqual(6)
      expect(geometry.cardHeight).toBeGreaterThanOrEqual(76)
      expect(geometry.cardHeight).toBeLessThanOrEqual(92)
    }
    measurements.push({ surface: 'module', width, ...geometry })
    await page.screenshot({ path: `${evidence}/module-${width}.png` })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const target = page.locator(`[data-task-uuid="${first.tasks[60]!.uuid}"]`)
  await target.scrollIntoViewIfNeeded()
  const grid = page.locator('.module-task-grid').first()
  const before = await grid.boundingBox()
  const originalScroll = await page.evaluate(() => scrollY)
  for (let i = 0; i < 20; i++) {
    await target.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Flag', { exact: true })).toBeVisible()
    const after = await grid.boundingBox()
    expect(Math.abs(after!.width - before!.width)).toBeLessThanOrEqual(1)
    const box = await dialog.boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(680)
    expect(box!.width).toBeLessThanOrEqual(800)
    if (i === 0) await page.mouse.click(10, 100)
    else await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`${root}$`))
    await expect(target).toBeFocused()
    expect(Math.abs((await page.evaluate(() => scrollY)) - originalScroll)).toBeLessThanOrEqual(1)
  }
  await target.click()
  await expect(page.getByRole('dialog').getByLabel('Flag', { exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goForward()
  await expect(page.getByRole('dialog').getByLabel('Flag', { exact: true })).toBeVisible()
  await page.reload()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Flag', { exact: true })).toBeVisible()
  await dialog.getByLabel('Flag', { exact: true }).fill('flag{incorrect}')
  await dialog.getByRole('button', { name: 'Submit flag', exact: true }).click()
  await expect(dialog.getByText('Incorrect flag. Try again.', { exact: true })).toBeVisible()
  const popupPromise = page.waitForEvent('popup')
  await dialog.getByRole('link', { name: /Open .*in new tab/ }).click()
  const standalone = await popupPromise
  await expect(standalone).toHaveURL(new RegExp(`/tasks/${first.tasks[60]!.uuid}$`))
  await expect(standalone.getByRole('dialog')).toHaveCount(0)
  await expect(standalone.getByLabel('Flag', { exact: true })).toBeVisible()
  await standalone.getByLabel('Flag', { exact: true }).fill(flag)
  await standalone.getByRole('button', { name: 'Submit flag', exact: true }).click()
  await expect(standalone.getByText('Accepted · +50 points', { exact: true })).toBeVisible()
  await standalone.close()
  await page.bringToFront()
  await page.getByRole('button', { name: 'Close task', exact: true }).click()
  await expect(target).toContainText('Solved')
  expect((await call(request, `/boards/${board.uuid}/me`, learner.accessToken)).score).toBe(50)

  // Deliberate fault injection (RF02 contract): the REAL backend accepts the
  // next write, but its response is lost. No successful response is fabricated;
  // the dock must show the ambiguous-transport state and then resolve through
  // the authoritative reconciliation to exactly one accepted outcome — no
  // obsolete network error, no unsafe duplicate retry, score only counted once.
  const second = first.tasks[0]!
  await page.locator(`[data-task-uuid="${second.uuid}"]`).click()
  const submissionUrl = `**/api/v2${root}/tasks/${second.uuid}/submissions`
  await page.route(submissionUrl, async (route) => {
    const real = await route.fetch()
    expect(real.ok()).toBe(true)
    await route.abort('failed')
    await page.unroute(submissionUrl)
  })
  await page.getByRole('dialog').getByLabel('Flag', { exact: true }).fill(flag)
  await page.getByRole('button', { name: 'Submit flag', exact: true }).click()
  // Ambiguous transport: the dock asks the parent to reconcile instead of
  // claiming rejection. A task read alone cannot prove THIS attempt's verdict
  // or points, so the honest resolved presentation is the solved state plus
  // the refreshed authoritative history (which carries the awarded points) —
  // never a fabricated 'Accepted' from the lost response.
  await expect(page.getByRole('dialog').getByText('Solved', { exact: true }).first()).toBeVisible({ timeout: 15000 })
  await expect(page.getByRole('dialog').getByText('Network error', { exact: false })).toHaveCount(0)
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Retry same submission' })).toHaveCount(0)
  await page.getByRole('dialog').locator('[data-slot="dock-history"] summary').click()
  await expect(page.getByRole('dialog').locator('[data-slot="dock-history"]')).toContainText('+50')
  expect((await call(request, `/boards/${board.uuid}/me`, learner.accessToken)).score).toBe(100)
  await page.getByRole('button', { name: 'Close task', exact: true }).click()
  const matrix = await call(request, `/boards/${board.uuid}/scoreboard/matrix`, learner.accessToken)
  expect(matrix.items[0].score).toBe(100)
  expect(matrix.items[0].cells).toHaveLength(2)
  expect(JSON.stringify(matrix)).not.toContain(flag)

  const manualRoot = `/boards/${board.uuid}/modules/${manualModule.uuid}`
  await page.goto(manualRoot)
  await page.locator(`[data-task-uuid="${manualTask.uuid}"]`).click()
  await page.getByLabel('Submission text', { exact: true }).fill('Unsaved explanation must survive browser Back.')
  const dirtyUrl = page.url()
  await page.goBack()
  const confirmation = page.getByRole('dialog', { name: 'Discard your unsaved answer?' })
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page).toHaveURL(dirtyUrl)
  await expect(page.getByLabel('Submission text', { exact: true })).toHaveValue('Unsaved explanation must survive browser Back.')
  await page.keyboard.press('Escape')
  await expect(confirmation).toBeVisible()
  await confirmation.getByRole('button', { name: 'Discard answer', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`${manualRoot}$`))
  await page.goForward()
  await expect(page.getByLabel('Submission text', { exact: true })).toHaveValue('')
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${root}$`))
  const manualStandalone = `${manualRoot}/tasks/${manualTask.uuid}`
  await page.goto(manualStandalone)
  await page.getByLabel('Submission text', { exact: true }).click()
  await page.getByLabel('Submission text', { exact: true }).fill('Standalone draft must preserve the history traversal.')
  // Direct standalone entry is a separate document. Browser Back therefore
  // uses beforeunload, not Vue Router's in-document confirmation dialog.
  const stayPrompt = page.waitForEvent('dialog')
  const canceledBack = page.evaluate(() => window.history.back())
  const nativeStay = await stayPrompt
  expect(nativeStay.type()).toBe('beforeunload')
  await nativeStay.dismiss()
  await canceledBack
  await expect(page).toHaveURL(new RegExp(`${manualStandalone}$`))
  await expect(page.getByLabel('Submission text', { exact: true })).toHaveValue('Standalone draft must preserve the history traversal.')
  const leavePrompt = page.waitForEvent('dialog')
  const confirmedBack = page.evaluate(() => window.history.back())
  const nativeLeave = await leavePrompt
  expect(nativeLeave.type()).toBe('beforeunload')
  await nativeLeave.accept()
  await confirmedBack
  await expect(page).toHaveURL(new RegExp(`${root}$`))
  await page.goForward()
  await expect(page).toHaveURL(new RegExp(`${manualStandalone}$`))
  await expect(page.getByLabel('Submission text', { exact: true })).toHaveValue('')
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${root}$`))

  const adminContext = await browser.newContext({ baseURL: process.env.E2E_BASE_URL, viewport: { width: 1440, height: 900 } })
  const studio = await adminContext.newPage()
  try {
    await signIn(studio, process.env.E2E_ADMIN_USERNAME!, process.env.E2E_ADMIN_PASSWORD!)
    await studio.goto(`/admin/boards/${board.uuid}?section=content&module=${modules[1]!.uuid}`)
    await expect(studio.locator('[data-slot="studio-task-table"] tbody tr').first()).toBeVisible()
    for (const width of [1440, 390, 320]) {
      await studio.setViewportSize({ width, height: 900 })
      const geometry = await studio.evaluate(() => {
        const rows = Array.from(document.querySelectorAll<HTMLElement>(innerWidth >= 768 ? '[data-slot="studio-task-table"] tbody tr' : '[data-slot="studio-task-list"] > li'))
          .filter((row) => row.getBoundingClientRect().width > 0)
        const boxes = rows.map((row) => row.getBoundingClientRect())
        return { count: boxes.length, typicalHeight: boxes[0]?.height, visibleRows: boxes.filter((box) => box.top >= 0 && box.bottom <= innerHeight).length, overflow: document.documentElement.scrollWidth > innerWidth }
      })
      expect(geometry.overflow).toBe(false)
      expect(geometry.count).toBeGreaterThan(0)
      if (width === 1440) expect(geometry.visibleRows).toBeGreaterThanOrEqual(10)
      measurements.push({ surface: 'studio', width, ...geometry })
      await studio.screenshot({ path: `${evidence}/studio-${width}.png`, fullPage: width < 768 })
    }
  } finally { await adminContext.close() }
  await writeFile(`${evidence}/reference-measurements.json`, JSON.stringify({
    fixture: board.uuid, measurements, faultInjection: ['Lost response after actual accepted submission'],
  }, null, 2))
})
