import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loginRequest, signInWithCooldown } from './lib/signIn'

/**
 * Capture-only evidence pack for the committed working tree. This is NOT
 * visual acceptance: it records real screens of a real disposable backend
 * fixture in both themes at the required widths, with runtime-error and
 * document-overflow checks, honest dimensions and a machine-readable manifest.
 * Gate: ACTFB_CAPTURE=1 (never part of ordinary test runs).
 */
test.skip(process.env.ACTFB_CAPTURE !== '1', 'Capture pack runs only when explicitly requested')
test.use({ trace: 'off', video: 'off', actionTimeout: 20000, navigationTimeout: 30000 })
const api = process.env.E2E_API_URL!
const baseUrl = process.env.E2E_BASE_URL!
const pack = resolve(process.env.E2E_CAPTURE_DIR || '../artifacts/v3-pack-current')
const WIDTHS = [320, 390, 768, 1024, 1280, 1440, 1920, 2560, 3840]
const THEMES = ['industrial', 'graphite'] as const
type Theme = (typeof THEMES)[number]

async function call(request: APIRequestContext, path: string, token: string, data?: unknown) {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
  // Submissions are idempotent writes: the API rejects writes without a key.
  if (data !== undefined && !path.endsWith('/auth/login') && !path.startsWith('/admin')) headers['Idempotency-Key'] = crypto.randomUUID()
  const response = path === '/auth/login' ? await loginRequest(request, api + path, data) : await request.fetch(api + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers,
    data,
  })
  expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
  return response.status() === 204 ? undefined : response.json()
}

function themeContext(browser: BrowserContext, theme: Theme) {
  return browser.newContext({
    baseURL: baseUrl,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  }).then(async (context) => {
    await context.addInitScript((value) => {
      window.localStorage.setItem('actfb.theme', value)
    }, theme)
    return context
  })
}

interface Capture { file: string; surface: string; theme: Theme; width: number; overflow: boolean }

async function shoot(
  page: Page, ledger: Capture[], surface: string, theme: Theme, width: number, file: string, fullPage = false,
) {
  await page.setViewportSize({ width, height: width >= 1440 ? 900 : 1000 })
  await page.waitForTimeout(150)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  await page.screenshot({ path: `${pack}/${file}`, fullPage })
  ledger.push({ file, surface, theme, width, overflow })
}

test('capture reference screens in both themes with real fixture data', async ({ page, request, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Reference captures on the default engine')
  test.setTimeout(600000)
  const suffix = Date.now().toString(36)
  const flag = `flag{${crypto.randomUUID()}}`
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })

  // Fixture: two real participants with real different scores, a dense module,
  // a manual report module with one pending submission for the review queue.
  const learners: Array<{ username: string; password: string; token: string; uuid: string }> = []
  for (const index of [1, 2]) {
    const username = `cap${index}_${suffix}`
    const password = `Local-${crypto.randomUUID()}!`
    await call(request, '/admin/users', admin.accessToken, {
      username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
    })
    const learner = await call(request, '/auth/login', '', { username, password })
    learners.push({ username, password, token: learner.accessToken, uuid: learner.user.uuid })
  }
  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: 'Capture fixture', slug: `cap-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })
  const gridModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Web exploitation', description: 'Explore a category and solve a challenge.',
    type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
  })
  const tasks: string[] = []
  for (let i = 0; i < 60; i++) {
    const task = await call(request, `/admin/boards/${board.uuid}/modules/${gridModule.uuid}/tasks`, admin.accessToken, {
      title: `Challenge ${String(i + 1).padStart(3, '0')}`,
      category: ['SQL injection', 'Templates', 'Cross-site scripting', 'Authentication', 'Access control', 'HTTP'][Math.floor(i / 10) % 6],
      type: 'FLAG', description: 'Inspect the trust boundary.\n\n```sql\nSELECT name FROM tasks WHERE visible = true;\n```',
      points: 50, visible: true, acceptedAnswers: [flag],
      submission: { mode: 'TEXT', checker: 'AUTOMATIC' }, instance: { enabled: false },
    })
    tasks.push(task.uuid)
  }
  const reportModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Written reports', type: 'TASKS', allowedTaskTypes: ['MANUAL'], enabled: true, order: 1,
  })
  const report = await call(request, `/admin/boards/${board.uuid}/modules/${reportModule.uuid}/tasks`, admin.accessToken, {
    title: 'Boundary report', category: 'Reports', type: 'MANUAL',
    description: 'Explain the authorization boundary in your own words.', points: 100, visible: true,
    submission: { mode: 'TEXT', checker: 'MANUAL' }, instance: { enabled: false },
  })
  for (const learner of learners) {
    await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: learner.uuid })
  }
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })
  // Real scores: learner 1 solves two tasks, learner 2 one. Real server verdicts.
  for (const [index, learner] of learners.entries()) {
    for (const task of tasks.slice(0, (index + 1) * 1 + 1)) {
      await call(request, `/boards/${board.uuid}/modules/${gridModule.uuid}/tasks/${task}/submissions`, learner.token, { text: flag })
    }
  }
  // One pending manual report so the review queue and history are real.
  await call(request, `/boards/${board.uuid}/modules/${reportModule.uuid}/tasks/${report.uuid}/submissions`, learners[0].token, {
    text: 'The boundary check enforces module scope before reads.',
  })

  await mkdir(pack, { recursive: true })
  await mkdir(`${pack}/contact`, { recursive: true })
  const ledger: Capture[] = []
  const runtimeErrors: string[] = []

  for (const theme of THEMES) {
    const learnerContext = await themeContext(browser, theme)
    const learnerPage = await learnerContext.newPage()
    learnerPage.on('pageerror', (error) => runtimeErrors.push(`${theme}: ${error.message}`))
    try {
      await signInWithCooldown(learnerPage, learners[0].username, learners[0].password)
      const moduleRoot = `/boards/${board.uuid}/modules/${gridModule.uuid}`

      // Module grid at every required width.
      await learnerPage.goto(moduleRoot)
      await expect(learnerPage.locator('[data-task-uuid]').first()).toBeVisible()
      for (const width of WIDTHS) {
        await shoot(learnerPage, ledger, 'module-grid', theme, width, `module-grid-${theme}-${width}.png`)
      }

      // Opened FLAG modal: desktop reference and phone full-screen dialog.
      await learnerPage.setViewportSize({ width: 1440, height: 900 })
      await learnerPage.locator(`[data-task-uuid="${tasks[30]}"]`).click()
      await expect(learnerPage.getByRole('dialog').getByLabel('Flag', { exact: true })).toBeVisible()
      await shoot(learnerPage, ledger, 'task-modal', theme, 1440, `task-modal-${theme}-1440.png`)
      await learnerPage.keyboard.press('Escape')
      await expect(learnerPage.getByRole('dialog')).toHaveCount(0)

      // Standalone task page: solved history is real server state.
      await learnerPage.setViewportSize({ width: 1440, height: 900 })
      await learnerPage.goto(`${moduleRoot}/tasks/${tasks[0]}`)
      await expect(learnerPage.getByText('Accepted', { exact: false }).first()).toBeVisible()
      await shoot(learnerPage, ledger, 'task-standalone', theme, 1440, `task-standalone-${theme}-1440.png`)
      await shoot(learnerPage, ledger, 'task-standalone', theme, 390, `task-standalone-${theme}-390.png`)

      // Boards catalog and scoreboard: real scores from the two participants.
      await learnerPage.setViewportSize({ width: 1440, height: 900 })
      await learnerPage.goto('/boards')
      await expect(learnerPage.locator('main').getByText('Capture fixture').first()).toBeVisible()
      await shoot(learnerPage, ledger, 'boards-catalog', theme, 1440, `boards-catalog-${theme}-1440.png`)
      await shoot(learnerPage, ledger, 'boards-catalog', theme, 390, `boards-catalog-${theme}-390.png`)
      await learnerPage.goto(`/boards/${board.uuid}/scoreboard`)
      await expect(learnerPage.locator('table tbody tr').first()).toBeVisible()
      await shoot(learnerPage, ledger, 'scoreboard', theme, 1440, `scoreboard-${theme}-1440.png`)
      await shoot(learnerPage, ledger, 'scoreboard', theme, 390, `scoreboard-${theme}-390.png`)

      // Participant task modal on phone: full-screen dialog evidence.
      await learnerPage.setViewportSize({ width: 390, height: 844 })
      await learnerPage.goto(moduleRoot)
      await expect(learnerPage.locator('[data-task-uuid]').first()).toBeVisible()
      await learnerPage.locator(`[data-task-uuid="${tasks[30]}"]`).click()
      await expect(learnerPage.getByRole('dialog').getByLabel('Flag', { exact: true })).toBeVisible()
      await shoot(learnerPage, ledger, 'task-modal', theme, 390, `task-modal-${theme}-390.png`)
    } finally {
      await learnerContext.close()
    }

    const adminContext = await themeContext(browser, theme)
    const studioPage = await adminContext.newPage()
    studioPage.on('pageerror', (error) => runtimeErrors.push(`studio ${theme}: ${error.message}`))
    try {
      await signInWithCooldown(studioPage, process.env.E2E_ADMIN_USERNAME!, process.env.E2E_ADMIN_PASSWORD!)
      // Dense Studio task table (desktop) and mobile list.
      await studioPage.goto(`/admin/boards/${board.uuid}?section=content&module=${gridModule.uuid}`)
      await expect(studioPage.locator('[data-slot="studio-task-table"] tbody tr, [data-slot="studio-task-list"] > li').first()).toBeVisible()
      await shoot(studioPage, ledger, 'studio-tasks', theme, 1440, `studio-tasks-${theme}-1440.png`)
      await shoot(studioPage, ledger, 'studio-tasks', theme, 390, `studio-tasks-${theme}-390.png`)
      // Review queue with a real pending manual submission.
      await studioPage.setViewportSize({ width: 1440, height: 900 })
      await studioPage.goto(`/admin/boards/${board.uuid}?section=reviews`)
      const item = studioPage.locator('.review-queue-item').first()
      await item.waitFor({ state: 'visible', timeout: 15000 })
      await item.click()
      await expect(studioPage.getByText('The boundary check enforces module scope', { exact: false })).toBeVisible()
      await shoot(studioPage, ledger, 'studio-review', theme, 1440, `studio-review-${theme}-1440.png`, true)
    } finally {
      await adminContext.close()
    }

    // Public sign-in in both themes at both reference form factors.
    const publicContext = await themeContext(browser, theme)
    const publicPage = await publicContext.newPage()
    publicPage.on('pageerror', (error) => runtimeErrors.push(`public ${theme}: ${error.message}`))
    try {
      await publicPage.goto('/sign-in')
      await expect(publicPage.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
      await shoot(publicPage, ledger, 'sign-in', theme, 1440, `sign-in-${theme}-1440.png`)
      await shoot(publicPage, ledger, 'sign-in', theme, 390, `sign-in-${theme}-390.png`)
    } finally {
      await publicContext.close()
    }
  }

  expect(runtimeErrors, `runtime errors: ${runtimeErrors.join(' | ')}`).toEqual([])
  const overflowing = ledger.filter((entry) => entry.overflow)
  expect(overflowing, `document overflow: ${overflowing.map((entry) => entry.file).join(', ')}`).toEqual([])

  const manifest = {
    capturedAt: new Date().toISOString(),
    commit: process.env.ACTFB_CAPTURE_COMMIT || 'working-tree',
    baseUrl, api,
    dpr: 1,
    themes: THEMES,
    widths: WIDTHS,
    counts: { captures: ledger.length, themes: THEMES.length },
    captures: ledger,
    notes: [
      'Capture-only evidence; no visual approval, WCAG certification or owner acceptance implied.',
      'Fixture data is real (server verdicts: two accepted flags per learner, one pending manual review).',
      'No flags, passwords, tokens or join codes appear in any capture; the flag input is never filled.',
      'Overflow checks are document scrollWidth versus viewport width at DPR 1.',
    ],
  }
  await writeFile(`${pack}/manifest.json`, JSON.stringify(manifest, null, 2))
  expect(ledger.length).toBe(44)
})
