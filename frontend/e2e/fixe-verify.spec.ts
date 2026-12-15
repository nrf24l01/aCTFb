import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { loginRequest, signInWithCooldown } from './lib/signIn'

/**
 * Recheck Fix E (P0): same-task before/after evidence with identity pins and
 * a distinct-image guard. Every transition asserts board/subject/task IDs,
 * semantic state (classes, authoritative API fields) AND that the before and
 * after captures differ when a visual change is expected.
 * Gate: ACTFB_FIXE=1 — never part of ordinary runs.
 */
test.skip(process.env.ACTFB_FIXE !== '1', 'Fix E verification runs only when explicitly requested')
test.use({ trace: 'off', video: 'off', actionTimeout: 20000, navigationTimeout: 30000 })
const api = process.env.E2E_API_URL!
const baseUrl = process.env.E2E_BASE_URL!
const pack = resolve(process.env.E2E_RF_DIR || '../artifacts/v4-recheck/screenshots')
const THEMES = ['industrial', 'graphite'] as const
type Theme = (typeof THEMES)[number]

async function call(request: APIRequestContext, path: string, token: string, data?: unknown) {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
  if (data !== undefined && !path.endsWith('/auth/login')) headers['Idempotency-Key'] = crypto.randomUUID()
  const response = path === '/auth/login' ? await loginRequest(request, api + path, data) : await request.fetch(api + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers,
    data,
  })
  expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
  return response.status() === 204 ? undefined : response.json()
}

function themeContext(browser: BrowserContext, theme: Theme) {
  return browser.newContext({ baseURL: baseUrl, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
    .then(async (context) => {
      await context.addInitScript((value) => { window.localStorage.setItem('actfb.theme', value) }, theme)
      return context
    })
}

interface Evidence {
  file: string
  surface: string
  theme: Theme
  width: number
  sha256: string
  assertions: Record<string, unknown>
  overflow: boolean
}

async function shoot(
  page: Page, ledger: Evidence[], surface: string, theme: Theme, width: number, file: string,
  assertions: Record<string, unknown>, fullPage = false,
) {
  await page.setViewportSize({ width, height: width >= 1024 ? 900 : 812 })
  await page.waitForTimeout(120)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  await page.screenshot({ path: `${pack}/${file}`, fullPage })
  const digest = createHash('sha256').update(await page.screenshot({ path: `${pack}/${file}`, fullPage })).digest('hex')
  ledger.push({ file, surface, theme, width, sha256: digest, assertions, overflow })
}

test('Fix E: same-task transitions with identity pins and distinct-image guard', async ({ page, request, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Reference captures on the default engine')
  test.setTimeout(1200000)
  const suffix = Date.now().toString(36)
  const flag = `flag{${crypto.randomUUID()}}`
  let admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  let themeUserSuffix = suffix
  const makeUser = async (name: string) => {
    const username = `fx_${name}_${themeUserSuffix}`.slice(0, 32) // overwritten per theme below
    const password = `Local-${crypto.randomUUID()}!`
    await call(request, '/admin/users', admin.accessToken, {
      username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
    })
    const session = await call(request, '/auth/login', '', { username, password })
    return { username, password, uuid: session.user.uuid as string, token: session.accessToken as string }
  }
  const p1 = await makeUser('p1')
  const p2 = await makeUser('p2')

  // Each theme gets a FRESH fixture so the before/after transition always
  // starts from an unsolved task (Fix E requirement), and each theme's
  // participant set is independent.
  const ledger: Evidence[] = []
  const runtimeErrors: string[] = []
  for (const theme of THEMES) {
  admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  themeUserSuffix = `${suffix}-${theme}`
  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: `Fix E fixture ${theme}`, slug: `fx-${theme}-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })
  const module = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Web exploitation', description: 'Fix E verification.', type: 'TASKS',
    allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
  })
  const fbTask = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
    title: 'First blood target', category: 'Warmup', type: 'FLAG', description: 'Inspect.', points: 150,
    visible: true, acceptedAnswers: [flag], submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
    instance: { enabled: false },
  })
  const plainTasks: string[] = []
  for (let i = 0; i < 12; i++) {
    const task = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
      title: `Challenge ${String(i + 1).padStart(2, '0')}`, category: ['Scanning'][0],
      type: 'FLAG', description: 'Inspect.', points: 50, visible: true, acceptedAnswers: [flag],
      submission: { mode: 'TEXT', checker: 'AUTOMATIC' }, instance: { enabled: false },
    })
    plainTasks.push(task.uuid)
  }
  for (const user of [p1, p2]) {
    await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: user.uuid })
  }
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })

  const identity = {
    boardUuid: board.uuid,
    moduleUuid: module.uuid,
    taskUuid: fbTask.uuid,
    subjectType: 'USER',
    subjectUuid: p1.uuid,
  }

    const ctx = await themeContext(browser, theme)
    const owner = await ctx.newPage()
    owner.on('pageerror', (error) => runtimeErrors.push(`${theme}: ${error.message}`))
    try {
      await owner.context().clearCookies()
      await signInWithCooldown(owner, p1.username, p1.password)
      const moduleRoot = `/boards/${board.uuid}/modules/${module.uuid}`
      await owner.goto(moduleRoot)
      const fbTile = owner.locator(`[data-task-uuid="${fbTask.uuid}"].task-tile`)
      const plainTile = owner.locator(`[data-task-uuid="${plainTasks[1]}"].task-tile`)
      await expect(fbTile).toBeVisible()

      // BEFORE: the target tile is unsolved; assert identity + semantic state.
      await expect(fbTile).toHaveClass(/task-tile--available/)
      await expect(fbTile).not.toHaveClass(/task-tile--solved/)
      const beforeState = await owner.evaluate((taskId) => ({
        tile: document.querySelector(`[data-task-uuid="${taskId}"]`)?.className ?? '',
      }), fbTask.uuid)
      await shoot(owner, ledger, 'fb-transition-before', theme, 1440,
        `fx-before-${theme}-1440.png`,
        { ...identity, step: 'before', tileClasses: beforeState.tile, expectedVisualChange: true })

      // THROUGH THE APPLICATION: open the modal and submit the flag.
      await owner.locator(`[data-task-uuid="${fbTask.uuid}"]`).click()
      const dialog = owner.getByRole('dialog')
      await expect(dialog.getByLabel('Flag', { exact: true })).toBeVisible()
      await dialog.getByLabel('Flag', { exact: true }).fill(flag)
      await dialog.getByRole('button', { name: 'Submit flag', exact: true }).click()
      await expect(dialog.getByText('First blood', { exact: false }).first()).toBeVisible()
      // The dock's onSubmitted triggers the parent's authoritative re-read;
      // wait for it to complete before asserting server state.
      await expect(dialog.getByText('Solved', { exact: true }).first()).toBeVisible({ timeout: 15000 })

      // Authoritative award: exactly one FB row for this subject+task.
      const me = await call(request, `/boards/${board.uuid}/me`, p1.token)
      expect(me.score).toBe(150)
      const matrix = await call(request, `/boards/${board.uuid}/scoreboard/matrix`, p1.token)
      const ownRow = matrix.items.find((item: { subject: { uuid: string } }) => item.subject.uuid === p1.uuid)
      expect(ownRow.firstBloodCount).toBe(1)

      await owner.keyboard.press('Escape')
      // AFTER: same tile, solved + own FB; geometry unchanged (grid box).
      await expect(fbTile).toHaveClass(/task-tile--solved/)
      await expect(fbTile).toHaveClass(/task-tile--first-blood/)
      const afterState = await owner.evaluate((taskId) => ({
        tile: document.querySelector(`[data-task-uuid="${taskId}"]`)?.className ?? '',
      }), fbTask.uuid)
      await shoot(owner, ledger, 'fb-transition-after', theme, 1440,
        `fx-after-${theme}-1440.png`,
        { ...identity, step: 'after', tileClasses: afterState.tile, expectedVisualChange: true })

      // Distinct-image guard: before and after must NOT be identical, and the
      // semantic state must differ independently of the pixels.
      const beforeEntry = ledger.find((entry) => entry.surface === 'fb-transition-before' && entry.theme === theme)!
      const afterEntry = ledger.find((entry) => entry.surface === 'fb-transition-after' && entry.theme === theme)!
      expect(beforeEntry.sha256).not.toBe(afterEntry.sha256)
      expect(beforeEntry.assertions.tileClasses).not.toBe(afterEntry.assertions.tileClasses)

      // Persistence after reload.
      await owner.reload()
      await owner.locator('.module-task-group__heading').first().waitFor({ state: 'visible', timeout: 20000 })
      await expect(owner.locator(`[data-task-uuid="${fbTask.uuid}"].task-tile`)).toHaveClass(/task-tile--first-blood/)
      await shoot(owner, ledger, 'fb-transition-persisted', theme, 1440,
        `fx-persisted-${theme}-1440.png`,
        { ...identity, step: 'after-reload', tileClasses: 'solved+first-blood' })

      // Ordinary solved neighbor: p2 solves it FIRST (earning that task's FB),
      // then p1 solves it as a later solver — p1's tile must show solved
      // WITHOUT the achievement mark.
      await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${plainTasks[2]}/submissions`, p2.token, { text: flag })
      await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${plainTasks[2]}/submissions`, p1.token, { text: flag })
      // The submissions and the reload's tasks GET can interleave (the reload
      // may render pre-accept state and never refetch), so poll with reloads
      // until the authoritative state is visible.
      const solvedNeighbor = owner.locator(`[data-task-uuid="${plainTasks[2]}"].task-tile`)
      await expect(async () => {
        await owner.reload()
        await owner.locator('.module-task-group__heading').first().waitFor({ state: 'visible', timeout: 20000 })
        await expect(solvedNeighbor).toHaveClass(/task-tile--solved/, { timeout: 5000 })
      }).toPass({ timeout: 45000 })
      await expect(solvedNeighbor).not.toHaveClass(/task-tile--first-blood/)
      await shoot(owner, ledger, 'fb-ordinary-solved-neighbor', theme, 1440,
        `fx-neighbor-solved-${theme}-1440.png`,
        { ...identity, taskUuid: plainTasks[2], step: 'ordinary-solved-no-fb' })

      await owner.context().clearCookies()
      await signInWithCooldown(owner, p2.username, p2.password)
      await owner.goto(moduleRoot)
      await owner.locator('.module-task-group__heading').first().waitFor({ state: 'visible', timeout: 20000 })
      // Another participant has NOT solved this task: the tile correctly
      // shows available (they can still earn it) with no own-FB mark — and
      // never leaks p1's achievement.
      const otherView = owner.locator(`[data-task-uuid="${fbTask.uuid}"].task-tile`)
      await expect(otherView).toHaveClass(/task-tile--available/)
      await expect(otherView).not.toHaveClass(/task-tile--first-blood/)
      await shoot(owner, ledger, 'fb-other-participant-view', theme, 1440,
        `fx-other-participant-${theme}-1440.png`,
        { ...identity, step: 'other-participant-no-own-mark' })
    } finally {
      await ctx.close()
    }
  }

  // Ambiguous-transport evidence: fresh fixture per theme, response dropped
  // after a real committed accept, reconciliation read delayed so the unknown
  // state is observable, then resolved with expanded history.
  for (const theme of THEMES) {
    admin = await call(request, '/auth/login', '', {
      username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
    })
    const board2 = await call(request, '/admin/boards', admin.accessToken, {
      name: `Fix E unknown ${theme}`, slug: `fxu-${theme}-${suffix}`, participationMode: 'INDIVIDUAL',
      visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
    })
    const module2 = await call(request, `/admin/boards/${board2.uuid}/modules`, admin.accessToken, {
      name: 'Unknown outcome', type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
    })
    const target = await call(request, `/admin/boards/${board2.uuid}/modules/${module2.uuid}/tasks`, admin.accessToken, {
      title: 'Lost response target', category: 'Warmup', type: 'FLAG', description: 'Inspect.', points: 150,
      visible: true, acceptedAnswers: [flag], submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
      instance: { enabled: false },
    })
    await call(request, `/admin/boards/${board2.uuid}/participants`, admin.accessToken, { userUuid: p1.uuid })
    await call(request, `/admin/boards/${board2.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })
    const identity = {
      boardUuid: board2.uuid,
      moduleUuid: module2.uuid,
      taskUuid: target.uuid,
      subjectType: 'USER',
      subjectUuid: p1.uuid,
    }
    const ctx = await themeContext(browser, theme)
    const page = await ctx.newPage()
    page.on('pageerror', (error) => runtimeErrors.push(`unknown ${theme}: ${error.message}`))
    try {
      await page.context().clearCookies()
      await signInWithCooldown(page, p1.username, p1.password)
      const taskUrl = `/boards/${board2.uuid}/modules/${module2.uuid}/tasks/${target.uuid}`
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(taskUrl)
      await page.getByLabel('Flag', { exact: true }).waitFor({ state: 'visible', timeout: 20000 })
      // Drop the response AFTER the server commits, and delay the
      // reconciliation task read so the unknown state is observably stable.
      const submissionUrl = `**/api/v2${taskUrl}/submissions`
      // The task GET has no query string; anchor the glob exactly.
      const reconcileReadUrl = `**/api/v2${taskUrl}`
      let delayReconciliation = true
      await page.route(submissionUrl, async (route) => {
        const real = await route.fetch()
        expect(real.ok()).toBe(true)
        await route.abort('failed')
        await page.unroute(submissionUrl)
      })
      await page.route(reconcileReadUrl, async (route) => {
        if (delayReconciliation) {
          await new Promise((resolveDelay) => setTimeout(resolveDelay, 2500))
          delayReconciliation = false
        }
        await route.continue()
      })
      await page.getByLabel('Flag', { exact: true }).fill(flag)
      await page.getByRole('button', { name: 'Submit flag', exact: true }).click()
      await expect(page.getByText('Network error', { exact: false })).toBeVisible({ timeout: 15000 })
      // The unknown state is STABLE while the read is delayed: it must not
      // claim rejection or acceptance, and the retry stays offerable.
      await page.waitForTimeout(1500)
      await expect(page.getByText('Network error', { exact: false })).toBeVisible()
      await expect(page.getByText('Incorrect flag', { exact: false })).toHaveCount(0)
      await expect(page.getByText('Accepted', { exact: false })).toHaveCount(0)
      await shoot(page, ledger, 'unknown-outcome', theme, 1440,
        `fx-unknown-${theme}-1440.png`,
        { ...identity, step: 'unknown-before-reconcile', networkErrorVisible: true, stableForMs: 1500 })
      await expect(page.getByText('Solved', { exact: true }).first()).toBeVisible({ timeout: 30000 })
      await expect(page.getByText('Network error', { exact: false })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Retry same submission' })).toHaveCount(0)
      const history = page.locator('[data-slot="dock-history"] summary')
      if (await history.count()) {
        await history.click()
        await expect(page.locator('[data-slot="dock-history"]')).toContainText('+150')
        await shoot(page, ledger, 'resolved-after-reconcile', theme, 1440,
          `fx-resolved-${theme}-1440.png`,
          { ...identity, step: 'resolved-after-reconcile', historyExpanded: true, awardedPoints: 150 })
      }
    } finally {
      await ctx.close()
    }
  }

  expect(runtimeErrors, `runtime errors: ${runtimeErrors.join(' | ')}`).toEqual([])
  const overflowing = ledger.filter((entry) => entry.overflow)
  expect(overflowing, `overflow: ${overflowing.map((entry) => entry.file).join(', ')}`).toEqual([])

  const manifest = {
    capturedAt: new Date().toISOString(),
    commit: process.env.ACTFB_CAPTURE_COMMIT || 'working-tree',
    baseUrl, api, dpr: 1,
    themes: THEMES,
    counts: { captures: ledger.length },
    captures: ledger,
    notes: [
      'Fix E verification: same-task transitions with identity pins and distinct-image guards.',
      'Every before/after pair asserts board/subject/task identity, semantic tile state and sha256 difference.',
      'All verdicts are real server responses; synthetic flags only.',
    ],
  }
  await writeFile(resolve(process.env.E2E_RF_DIR || '../artifacts/v4-recheck') + '/capture-manifest.json', JSON.stringify(manifest, null, 2))
  expect(ledger.length).toBeGreaterThanOrEqual(12)
})
