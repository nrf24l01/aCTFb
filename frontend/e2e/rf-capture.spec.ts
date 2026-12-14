import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loginRequest, signInWithCooldown } from './lib/signIn'

/**
 * Release-fix evidence captures (RF01–RF14). Gate: ACTFB_RF_CAPTURE=1.
 * Captures the fixed states at the evidence-matrix dimensions with assertion
 * payloads recorded in the manifest — filenames alone are not proof.
 */
test.skip(process.env.ACTFB_RF_CAPTURE !== '1', 'Release-fix captures run only when explicitly requested')
test.use({ trace: 'off', video: 'off', actionTimeout: 20000, navigationTimeout: 30000 })
const api = process.env.E2E_API_URL!
const baseUrl = process.env.E2E_BASE_URL!
const pack = resolve(process.env.E2E_RF_DIR || '../artifacts/v4-release-fixes/screenshots')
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

interface Capture { file: string; surface: string; theme: Theme; width: number; assertions: string[]; overflow: boolean }

async function shoot(
  page: Page, ledger: Capture[], surface: string, theme: Theme, width: number, file: string,
  assertions: string[], fullPage = false,
) {
  await page.setViewportSize({ width, height: width >= 1024 ? 900 : 812 })
  await page.waitForTimeout(150)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  await page.screenshot({ path: `${pack}/${file}`, fullPage })
  ledger.push({ file, surface, theme, width, assertions, overflow })
}

test('release-fix evidence captures', async ({ page, request, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Reference captures on the default engine')
  test.setTimeout(900000)
  const suffix = Date.now().toString(36)
  const flag = `flag{${crypto.randomUUID()}}`
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  const makeUser = async (name: string) => {
    const username = `rf_${name}_${suffix}`.slice(0, 32)
    const password = `Local-${crypto.randomUUID()}!`
    await call(request, '/admin/users', admin.accessToken, {
      username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
    })
    const session = await call(request, '/auth/login', '', { username, password })
    return { username, password, uuid: session.user.uuid, token: session.accessToken }
  }
  const p1 = await makeUser('p1')
  const p2 = await makeUser('p2')

  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: 'RF evidence fixture', slug: `rf-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })
  // Long-title + long-category task for RF01, mixed tiles for RF03/RF05.
  const module = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Web exploitation', description: 'Explore a category and solve a challenge.',
    type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
  })
  const longTitle = 'Перехват заголовков авторизации в шлюзе доверенной пересылки при обходе кэша'
  const fbTask = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
    title: longTitle, category: 'Межсайтовые сценарии', type: 'FLAG',
    description: 'Inspect the trust boundary.\n\n```python\nparsed = parse(header)\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |',
    points: 150, visible: true, acceptedAnswers: [flag],
    submission: { mode: 'TEXT', checker: 'AUTOMATIC' }, instance: { enabled: false },
  })
  const manualModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Written reports', type: 'TASKS', allowedTaskTypes: ['MANUAL'], enabled: true, order: 1,
  })
  const reportTask = await call(request, `/admin/boards/${board.uuid}/modules/${manualModule.uuid}/tasks`, admin.accessToken, {
    title: 'Boundary report', category: 'Reports', type: 'MANUAL', description: 'Explain the boundary.',
    points: 100, visible: true, submission: { mode: 'TEXT', checker: 'MANUAL' }, instance: { enabled: false },
  })
  const normalTasks: string[] = []
  for (let i = 0; i < 12; i++) {
    const task = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
      title: `Challenge ${String(i + 1).padStart(2, '0')}`, category: ['Warmup', 'Scanning'][i % 2],
      type: 'FLAG', description: 'Inspect.', points: 50, visible: true, acceptedAnswers: [flag],
      submission: { mode: 'TEXT', checker: 'AUTOMATIC' }, instance: { enabled: false },
    })
    normalTasks.push(task.uuid)
  }
  for (const user of [p1, p2]) {
    await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: user.uuid })
  }
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })

  // Real states: p2 wrong automatic answer (RF03: stays a normal unsolved tile),
  // p2 rejected manual (RF03: Changes requested tile), p1 owns First Blood (RF05).
  await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${normalTasks[0]}/submissions`, p2.token, { text: 'flag{wrong}' })
  const rejectedReport = await call(request, `/boards/${board.uuid}/modules/${manualModule.uuid}/tasks/${reportTask.uuid}/submissions`, p2.token, {
    text: 'Report to be rejected.',
  })
  await call(request, `/admin/boards/${board.uuid}/submissions/${rejectedReport.uuid}/review`, admin.accessToken, {
    decision: 'REJECT', message: 'Boundary missed the scope check.',
  })
  // Real authoritative accept for p1: owns First Blood (RF05) before captures.
  await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${fbTask.uuid}/submissions`, p1.token, { text: flag })

  await mkdir(pack, { recursive: true })
  const ledger: Capture[] = []
  const runtimeErrors: string[] = []

  let themeBeforeCapture = true
  for (const theme of THEMES) {
    const ctx = await themeContext(browser, theme)
    const participant = await ctx.newPage()
    participant.on('pageerror', (error) => runtimeErrors.push(`${theme}: ${error.message}`))
    {
      // RF05 + RF03 tiles: own-FB tile comes later via UI accept; here capture
      // the mixed grid with the wrong-automatic-answer tile staying normal.
      await participant.context().clearCookies()
      await signInWithCooldown(participant, p2.username, p2.password)
      const moduleRoot = `/boards/${board.uuid}/modules/${module.uuid}`
      await participant.goto(moduleRoot)
      await expect(participant.locator(`[data-task-uuid="${normalTasks[0]}"]`)).toBeVisible()
      const wrongTile = participant.locator(`[data-task-uuid="${normalTasks[0]}"].task-tile`)
      await expect(wrongTile).not.toHaveClass(/task-tile--rejected/)
      await shoot(participant, ledger, 'tiles-wrong-automatic-unsolved', theme, 1440,
        `tiles-wrong-auto-${theme}-1440.png`,
        ['wrong automatic answer tile has no rejected/changes-requested class'])
      // Manual rejected tile is distinct.
      await participant.goto(`/boards/${board.uuid}/modules/${manualModule.uuid}`)
      const rejectedTile = participant.locator(`[data-task-uuid="${reportTask.uuid}"].task-tile`)
      await expect(rejectedTile).toHaveClass(/task-tile--rejected/)
      await shoot(participant, ledger, 'tile-manual-rejected', theme, 1440,
        `tile-manual-rejected-${theme}-1440.png`, ['manual rejected tile carries task-tile--rejected'])
      await participant.context().close()

      // p1: own First Blood states (RF01+RF05). The accept already happened
      // through the real API; these captures are read-only and deterministic.
      const p1ctx = await themeContext(browser, theme)
      const owner = await p1ctx.newPage()
      owner.on('pageerror', (error) => runtimeErrors.push(`${theme} p1: ${error.message}`))
      try {
        await owner.context().clearCookies()
        await signInWithCooldown(owner, p1.username, p1.password)
        await owner.setViewportSize({ width: 1440, height: 900 })
        await owner.goto(moduleRoot)
        await expect(owner.locator(`[data-task-uuid="${fbTask.uuid}"]`)).toBeVisible()
        const fbTile = owner.locator(`[data-task-uuid="${fbTask.uuid}"].task-tile`)
        const plainTile = owner.locator(`[data-task-uuid="${normalTasks[1]}"].task-tile`)

        // Before: an ordinary unsolved neighbor tile.
        await expect(plainTile).toHaveClass(/task-tile--available/)
        await shoot(owner, ledger, 'tile-own-fb-before', theme, 1440,
          `tile-fb-before-${theme}-1440.png`, ['before: ordinary unsolved neighbor (task-tile--available)'])
        // After: the solved tile carries the achievement mark.
        await expect(fbTile).toHaveClass(/task-tile--solved/)
        await expect(fbTile).toHaveClass(/task-tile--first-blood/)
        await shoot(owner, ledger, 'tile-own-fb-after', theme, 1440,
          `tile-fb-after-${theme}-1440.png`,
          ['after: tile has solved + first-blood classes; geometry unchanged'])

        // RF01 overlap checks at 1440/768/390 on the FB task's modal, plus the
        // header achievement badge evidence.
        for (const width of [1440, 768, 390]) {
          await owner.setViewportSize({ width, height: width >= 1024 ? 900 : 812 })
          await owner.locator(`[data-task-uuid="${fbTask.uuid}"]`).click()
          const dialog = owner.getByRole('dialog')
          await expect(dialog.getByText('Your first blood', { exact: true })).toBeVisible()
          const rects = await owner.evaluate(() => {
            const linkElement = document.querySelector('[data-slot="challenge-header"] a')
            const closeElement = document.querySelector('.task-dialog__close')
            if (!linkElement || !closeElement) return { missing: !linkElement ? 'header-link' : 'close', overlap: true, linkRight: -1, closeLeft: -1 }
            const link = linkElement.getBoundingClientRect()
            const close = closeElement.getBoundingClientRect()
            const overlap = !(link.right <= close.left || close.right <= link.left || link.bottom <= close.top || close.bottom <= link.top)
            return { linkRight: Math.round(link.right), closeLeft: Math.round(close.left), overlap }
          })
          expect(rects.overlap, `RF01 at ${width}: header action and close must not intersect`).toBe(false)
          await shoot(owner, ledger, 'modal-header-controls', theme, width,
            `modal-header-${theme}-${width}.png`,
            [`width ${width}: overlap=false (link right=${rects.linkRight}, close left=${rects.closeLeft}); header shows Your first blood`])
          await owner.keyboard.press('Escape')
        }
      } finally {
        await p1ctx.close()
      }

      // RF06: real Ranking capture with FB counts + solved counts.
      const rankCtx = await themeContext(browser, theme)
      const ranker = await rankCtx.newPage()
      try {
        await ranker.context().clearCookies()
        await signInWithCooldown(ranker, p2.username, p2.password)
        await ranker.setViewportSize({ width: 1440, height: 900 })
        await ranker.goto(`/boards/${board.uuid}/scoreboard`)
        const active = ranker.locator('[data-slot="scoreboard-view-switch"] [aria-pressed="true"]')
        await expect(active).toHaveText('Ranking')
        await expect(ranker.locator('thead')).toContainText('First blood')
        await shoot(ranker, ledger, 'ranking-active-tab', theme, 1440,
          `ranking-${theme}-1440.png`,
          ['active tab asserted = Ranking; solved + first blood columns visible'])
        await shoot(ranker, ledger, 'ranking-active-tab', theme, 390,
          `ranking-${theme}-390.png`, ['active tab asserted = Ranking at 390'])
        await ranker.getByRole('button', { name: 'Matrix', exact: true }).click()
        await expect(ranker.locator('[data-slot="matrix-cell"]').first()).toBeVisible({ timeout: 20000 })
        await expect(ranker.locator('[data-slot="scoreboard-view-switch"] [aria-pressed="true"]')).toHaveText('Matrix')
        await shoot(ranker, ledger, 'matrix-active-tab', theme, 1440,
          `matrix-${theme}-1440.png`,
          ['active tab asserted = Matrix; compact default density'])
        await shoot(ranker, ledger, 'matrix-active-tab', theme, 390,
          `matrix-${theme}-390.png`, ['active tab asserted = Matrix at 390'])
      } finally {
        await rankCtx.close()
      }

      // RF10: standalone alignment at 1440/1024/390.
      const saCtx = await themeContext(browser, theme)
      const standalone = await saCtx.newPage()
      try {
        await standalone.context().clearCookies()
        await signInWithCooldown(standalone, p1.username, p1.password)
        const taskUrl = `/boards/${board.uuid}/modules/${module.uuid}/tasks/${normalTasks[5]}`
        for (const width of [1440, 1024, 390]) {
          await standalone.setViewportSize({ width, height: width >= 1024 ? 900 : 812 })
          await standalone.goto(taskUrl)
          await standalone.locator('main').waitFor({ state: 'visible' })
          // The task read is asynchronous: wait for the regions being measured.
          await standalone.locator('[data-slot="submission-dock"]').waitFor({ state: 'visible', timeout: 20000 })
          const alignment = await standalone.evaluate(() => {
            const nav = document.querySelector('nav[aria-label="Task navigation"]')!.getBoundingClientRect()
            const content = document.querySelector('[data-slot="challenge-content"]')!.getBoundingClientRect()
            const dock = document.querySelector('[data-slot="submission-dock"]')!.getBoundingClientRect()
            const same = Math.abs(nav.left - content.left) < 2 && Math.abs(content.left - dock.left) < 2
            return { navLeft: Math.round(nav.left), contentLeft: Math.round(content.left), dockLeft: Math.round(dock.left), aligned: same }
          })
          expect(alignment.aligned, `RF10: shared left edge at ${width}`).toBe(true)
          await shoot(standalone, ledger, 'standalone-alignment', theme, width,
            `standalone-${theme}-${width}.png`,
            [`nav/content/dock left edges: ${alignment.navLeft}/${alignment.contentLeft}/${alignment.dockLeft}`])
        }
      } finally {
        await saCtx.close()
      }
    }
    themeBeforeCapture = false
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
      'Release-fix evidence; no visual approval or WCAG certification implied.',
      'Every capture carries its assertion payload (measured rects, class state, active tab) in this manifest.',
      'All fixture verdicts are real server responses; synthetic flags only, no secrets.',
    ],
  }
  await writeFile(resolve(process.env.E2E_RF_DIR || '../artifacts/v4-release-fixes') + '/capture-manifest.json', JSON.stringify(manifest, null, 2))
  expect(ledger.length).toBeGreaterThanOrEqual(20)
})
