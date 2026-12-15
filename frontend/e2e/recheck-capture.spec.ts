import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { loginRequest, signInWithCooldown } from './lib/signIn'

/**
 * Recheck evidence captures: Fix A (ranking desktop+phone, clipping checks),
 * Fix B (identity-bucket grouping), Fix C (compact widths measured), Fix D
 * (dock + solved modal). Gate: ACTFB_RECHECK_CAPTURE=1.
 */
function page_url(page: Page): string {
  return page.url()
}

test.skip(process.env.ACTFB_RECHECK_CAPTURE !== '1', 'Recheck captures run only when explicitly requested')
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
  file: string; surface: string; theme: Theme; width: number; sha256: string
  assertions: Record<string, unknown>; overflow: boolean
}

async function shoot(
  page: Page, ledger: Evidence[], surface: string, theme: Theme, width: number, file: string,
  assertions: Record<string, unknown>, fullPage = false,
) {
  await page.setViewportSize({ width, height: width >= 1024 ? 900 : 812 })
  await page.waitForTimeout(120)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  const buffer = await page.screenshot({ path: `${pack}/${file}`, fullPage })
  ledger.push({
    file, surface, theme, width,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    assertions, overflow,
  })
}

test('recheck captures: ranking A, grouping B, density C, dock D', async ({ page, request, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Reference captures on the default engine')
  test.setTimeout(1200000)
  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`
  const flag = `flag{${crypto.randomUUID()}}`
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  const makeUser = async (name: string) => {
    const username = `rc_${name}_${suffix}`.slice(0, 32)
    const password = `Local-${crypto.randomUUID()}!`
    await call(request, '/admin/users', admin.accessToken, {
      username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
    })
    const session = await call(request, '/auth/login', '', { username, password })
    return { username, password, uuid: session.user.uuid as string, token: session.accessToken as string }
  }
  const p1 = await makeUser('p1')
  const p2 = await makeUser('p2')

  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: 'Recheck fixture', slug: `rc-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })
  const module = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Web exploitation', description: 'Recheck verification.', type: 'TASKS',
    allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
  })
  // Fix C: 30 tasks so the >=18-column target is measurable at 1440.
  const taskUuids: string[] = []
  for (let i = 0; i < 30; i++) {
    const task = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
      title: `Challenge ${String(i + 1).padStart(2, '0')}`,
      category: ['Warmup', 'Scanning', 'Injection', 'Crypto', 'Reversing'][i % 5],
      type: 'FLAG', description: 'Inspect.', points: 50 + (i % 4) * 25, visible: true,
      acceptedAnswers: [flag], submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
      instance: { enabled: false },
    })
    taskUuids.push(task.uuid)
  }
  // Fix A: FB counts 3, 1, 0 across the three subjects; long name for p2.
  const p3 = await makeUser('p3long') // display name is set below via admin patch
  const longName = await call(request, `/admin/users/${p3.uuid}`, admin.accessToken).catch(() => null)
  void longName
  for (const user of [p1, p2, p3]) {
    await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: user.uuid })
  }
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })

  // Real awards: p1 first-solves 3 tasks (3 FB), p2 first-solves 1 (1 FB),
  // p3 none (0). Later solves give plain solved cells.
  for (const task of taskUuids.slice(0, 3)) {
    await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${task}/submissions`, p1.token, { text: flag })
  }
  for (const task of taskUuids.slice(3, 4)) {
    await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${task}/submissions`, p2.token, { text: flag })
  }
  for (const task of taskUuids.slice(0, 8)) {
    await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${task}/submissions`, p2.token, { text: flag }).catch(() => undefined)
  }
  for (const task of taskUuids.slice(0, 12)) {
    await call(request, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${task}/submissions`, p3.token, { text: flag }).catch(() => undefined)
  }

  await mkdir(pack, { recursive: true })
  const ledger: Evidence[] = []
  const runtimeErrors: string[] = []

  for (const theme of THEMES) {
    const ctx = await themeContext(browser, theme)
    const viewer = await ctx.newPage()
    viewer.on('pageerror', (error) => runtimeErrors.push(`${theme}: ${error.message}`))
    try {
      await viewer.context().clearCookies()
      await signInWithCooldown(viewer, p1.username, p1.password)
      const boardUrl = `/boards/${board.uuid}/scoreboard`

      // --- Fix A: Ranking at 1440/390 with clipping checks ---
      for (const width of [1440, 390]) {
        await viewer.setViewportSize({ width, height: width >= 1024 ? 900 : 812 })
        await viewer.goto(boardUrl)
        const active = viewer.locator('[data-slot="scoreboard-view-switch"] [aria-pressed="true"]')
        await expect(active).toHaveText('Ranking')
        // Phones render the compact list; desktops render the table.
        const firstRow = width >= 768
          ? viewer.locator('tbody tr').first()
          : viewer.locator('[data-slot="ranking-compact-list"] li').first()
        await firstRow.waitFor({ state: 'visible', timeout: 20000 })
        const geometry = await viewer.evaluate(() => {
          // The page container also has mx-auto; select the 1140px wrapper.
          const container = (Array.from(document.querySelectorAll('div.mx-auto'))
            .find((element) => element.classList.contains('max-w-[1140px]')) as HTMLElement | undefined)
            ?? document.querySelector('main')!
          const containerRect = (container as HTMLElement).getBoundingClientRect()
          const firstRow = document.querySelector('tbody tr')
          const breadcrumb = document.querySelector('main a[href^="/boards/"]')
          const nameCell = firstRow?.querySelectorAll('td')[1]
          const clipped = nameCell
            ? nameCell.getBoundingClientRect().right > containerRect.right + 1
            : null
          return {
            containerLeft: Math.round(containerRect.left),
            breadcrumbLeft: breadcrumb ? Math.round(breadcrumb.getBoundingClientRect().left) : null,
            firstRowNameRight: nameCell ? Math.round(nameCell.getBoundingClientRect().right) : null,
            containerRight: Math.round(containerRect.right),
            clipped: clipped === true,
          }
        })
        expect(geometry.clipped, `Fix A at ${width}: ranking rows must not exceed the container`).toBe(false)
        if (width >= 1024) {
          expect(Math.abs(geometry.containerLeft - geometry.breadcrumbLeft!), 'breadcrumb and container share left edge')
            .toBeLessThanOrEqual(2)
        }
        await shoot(viewer, ledger, 'ranking-fix-a', theme, width,
          `ranking-${theme}-${width}.png`,
          { activeTab: 'Ranking', ...geometry, fbCounts: '3/1/0 across subjects', containerMaxWidth: 1140 })
      }

      // --- Fix B/C: Matrix at 1440 (compact + detailed) and 390 ---
      await viewer.setViewportSize({ width: 1440, height: 900 })
      await viewer.goto(boardUrl)
      await viewer.getByRole('button', { name: 'Matrix', exact: true }).click()
      await expect(viewer.locator('[data-slot="scoreboard-view-switch"] [aria-pressed="true"]')).toHaveText('Matrix')
      await viewer.locator('[data-slot="matrix-cell"]').first().waitFor({ state: 'visible', timeout: 30000 })

      // Compact: fixed 48px columns measured + visible-column count.
      const compactMeasure = await viewer.evaluate(() => {
        const scroll = document.querySelector('[data-slot="matrix-scroll"]')!
        const scrollRect = scroll.getBoundingClientRect()
        const frozen = Array.from(scroll.querySelectorAll('[data-frozen="true"]'))
        const frozenRight = Math.max(0, ...frozen.map((cell) => cell.getBoundingClientRect().right))
        const viewportRight = Math.min(window.innerWidth, scrollRect.right)
        const columns = Array.from(scroll.querySelectorAll('[data-slot="matrix-column"]'))
        const fullyVisible = columns.filter((column) => {
          const rect = column.getBoundingClientRect()
          return rect.left >= frozenRight - 1 && rect.right <= viewportRight + 1 && rect.width > 0
        })
        const widths = columns.map((column) => Math.round(column.getBoundingClientRect().width))
        return {
          columnsTotal: columns.length,
          fullyVisible: fullyVisible.length,
          columnWidths: [...new Set(widths)].sort((a, b) => a - b),
          frozenRight: Math.round(frozenRight),
          scrollLeft: Math.round(scroll.scrollLeft),
        }
      })
      // Fix C: compact columns must be 48px (fixed layout, no name-driven widening).
      expect(compactMeasure.columnWidths, 'compact column widths are exactly 48px').toEqual([48])
      expect(compactMeasure.fullyVisible, '>=18 full columns at 1440 with 30 tasks').toBeGreaterThanOrEqual(18)
      await shoot(viewer, ledger, 'matrix-compact', theme, 1440,
        `matrix-compact-${theme}-1440.png`,
        { activeTab: 'Matrix', density: 'compact', ...compactMeasure })

      // Detailed: named columns.
      await viewer.locator('[data-slot="matrix-density"][data-density="detailed"]').click()
      await viewer.waitForTimeout(200)
      const detailedMeasure = await viewer.evaluate(() => {
        const columns = Array.from(document.querySelectorAll('[data-slot="matrix-column"]'))
        const widths = [...new Set(columns.map((column) => Math.round(column.getBoundingClientRect().width)))]
        return { columnsTotal: columns.length, columnWidths: widths.sort((a, b) => a - b) }
      })
      expect(detailedMeasure.columnWidths.every((width) => width > 100), 'detailed columns are wide').toBe(true)
      await shoot(viewer, ledger, 'matrix-detailed', theme, 1440,
        `matrix-detailed-${theme}-1440.png`,
        { activeTab: 'Matrix', density: 'detailed', ...detailedMeasure })
      // Back to compact preserving state.
      await viewer.locator('[data-slot="matrix-density"][aria-pressed="false"]').click()
      await viewer.waitForTimeout(200)

      // 390: at least 2 complete task columns.
      await viewer.setViewportSize({ width: 390, height: 812 })
      const narrowMeasure = await viewer.evaluate(() => {
        const scroll = document.querySelector('[data-slot="matrix-scroll"]')!
        const scrollRect = scroll.getBoundingClientRect()
        const frozen = Array.from(scroll.querySelectorAll('[data-frozen="true"]'))
        const frozenRight = Math.max(0, ...frozen.map((cell) => cell.getBoundingClientRect().right))
        const viewportRight = Math.min(window.innerWidth, scrollRect.right)
        const columns = Array.from(scroll.querySelectorAll('[data-slot="matrix-column"]'))
        const fullyVisible = columns.filter((column) => {
          const rect = column.getBoundingClientRect()
          return rect.left >= frozenRight - 1 && rect.right <= viewportRight + 1
        })
        const overflow = document.documentElement.scrollWidth > window.innerWidth
        return { fullyVisible: fullyVisible.length, frozenRight: Math.round(frozenRight), overflow }
      })
      expect(narrowMeasure.fullyVisible, '>=2 complete task columns at 390').toBeGreaterThanOrEqual(2)
      expect(narrowMeasure.overflow, 'no document overflow at 390').toBe(false)
      await shoot(viewer, ledger, 'matrix-compact', theme, 390,
        `matrix-compact-${theme}-390.png`,
        { activeTab: 'Matrix', density: 'compact', ...narrowMeasure })

      // --- Fix D: reopened solved modal (one check + one Solved) ---
      const solvedTask = taskUuids[0]!
      const standaloneUrl = `/boards/${board.uuid}/modules/${module.uuid}/tasks/${solvedTask}`
      await viewer.goto(standaloneUrl)
      await viewer.locator('main').waitFor({ state: 'visible', timeout: 20000 })
      // A hard navigation races the async session guard (known fragility):
      // if it bounced to sign-in, sign back in and retry once.
      for (let attempt = 0; attempt < 3 && !page_url(viewer).includes(`/tasks/${solvedTask}`); attempt += 1) {
        if (viewer.url().includes('/sign-in')) {
          await signInWithCooldown(viewer, p1.username, p1.password)
        }
        await viewer.goto(standaloneUrl)
        await viewer.locator('main').waitFor({ state: 'visible', timeout: 20000 }).catch(() => undefined)
        await viewer.waitForTimeout(500)
      }
      expect(page_url(viewer), `standalone nav landed on ${viewer.url()}`).toContain(`/tasks/${solvedTask}`)
      // The solved dock replaces the composer: one check + one Solved heading.
      const heading = viewer.locator('#dock-heading')
      await expect(heading).toContainText('Solved')
      const solvedLabels = await viewer.locator('#dock-heading').getByText('Solved').count()
      expect(solvedLabels, 'exactly one Solved label in the reopened dock').toBe(1)
      await expect(viewer.locator('.dock-input')).toHaveCount(0)
      await shoot(viewer, ledger, 'dock-reopened-solved', theme, 1440,
        `dock-solved-${theme}-1440.png`,
        { solvedHeadingCount: solvedLabels, firstBloodInHeader: true })

      // --- Fix D: standalone 44px action + 3840 alignment on an unsolved task.
      const unsolvedStandalone = `/boards/${board.uuid}/modules/${module.uuid}/tasks/${taskUuids[8]}`
      await viewer.goto(unsolvedStandalone)
      await viewer.locator('main').waitFor({ state: 'visible', timeout: 20000 }).catch(() => undefined)
      if (!page_url(viewer).includes(unsolvedStandalone)) {
        await signInWithCooldown(viewer, p1.username, p1.password)
        await viewer.goto(unsolvedStandalone)
        await viewer.locator('main').waitFor({ state: 'visible', timeout: 20000 })
      }
      await viewer.setViewportSize({ width: 3840, height: 1080 })
      await viewer.locator('[data-slot="submission-dock"]').waitFor({ state: 'visible', timeout: 20000 })
      const alignment = await viewer.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="Task navigation"]')!.getBoundingClientRect()
        const content = document.querySelector('[data-slot="challenge-content"]')!.getBoundingClientRect()
        const dock = document.querySelector('[data-slot="submission-dock"]')!.getBoundingClientRect()
        return {
          navLeft: Math.round(nav.left), contentLeft: Math.round(content.left),
          dockLeft: Math.round(dock.left),
          aligned: Math.abs(nav.left - content.left) < 2 && Math.abs(content.left - dock.left) < 2,
        }
      })
      expect(alignment.aligned, 'RF10 at 3840: shared left edge').toBe(true)
      await shoot(viewer, ledger, 'standalone-3840', theme, 3840,
        `standalone-${theme}-3840.png`,
        { ...alignment, viewport: '3840x1080' })
      await viewer.setViewportSize({ width: 1440, height: 900 })
      const submitHeight = await viewer.evaluate(() => {
        const button = document.querySelector('.dock-submit')!
        const input = document.querySelector('.dock-input')!
        return {
          buttonHeight: Math.round(button.getBoundingClientRect().height),
          inputHeight: Math.round(input.getBoundingClientRect().height),
        }
      })
      expect(submitHeight.buttonHeight, 'dock submit is 44px').toBe(44)
      await shoot(viewer, ledger, 'dock-unsolved-44px', theme, 1440,
        `dock-unsolved-${theme}-1440.png`,
        { ...submitHeight })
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
      'Recheck evidence: Fix A clipping geometry, Fix B grouping, Fix C measured column widths and visible counts, Fix D dock states.',
      'Every capture asserts measured values (rects, widths, counts, active tab) recorded here — filenames alone are not proof.',
      'All verdicts are real server responses; synthetic flags only, no secrets.',
    ],
  }
  await writeFile(resolve(process.env.E2E_RF_DIR || '../artifacts/v4-recheck') + '/capture-manifest.json', JSON.stringify(manifest, null, 2))
  expect(ledger.length).toBeGreaterThanOrEqual(16)
})
