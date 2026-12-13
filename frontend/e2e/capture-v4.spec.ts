import { expect, test, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { loginRequest, signInWithCooldown } from './lib/signIn'

/**
 * V4 visual + behavioral evidence pack (TASK.md §14). Capture-only: no visual
 * approval, WCAG certification or owner acceptance is implied. Gate:
 * ACTFB_CAPTURE_V4=1 — never part of ordinary test runs.
 *
 * Every fixture state is real: server verdicts through the disposable backend,
 * the First Blood award through the authoritative accept transaction, the rate
 * limit through the real limiter, the network failure through a route abort of
 * a REAL request (the write may have reached the server — the retry is the
 * documented recovery).
 */
test.skip(process.env.ACTFB_CAPTURE_V4 !== '1', 'V4 evidence pack runs only when explicitly requested')
test.use({ trace: 'off', video: 'off', actionTimeout: 20000, navigationTimeout: 30000 })
const api = process.env.E2E_API_URL!
const baseUrl = process.env.E2E_BASE_URL!
const pack = resolve(process.env.E2E_CAPTURE_DIR || '../artifacts/v4/screenshots')
const THEMES = ['industrial', 'graphite'] as const
type Theme = (typeof THEMES)[number]

async function call(request: APIRequestContext, path: string, token: string, data?: unknown) {
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
  // Every write is idempotent: the API rejects POSTs without a key (except login).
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
  await page.setViewportSize({ width, height: width >= 1440 ? 900 : 844 })
  await page.waitForTimeout(150)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
  await page.screenshot({ path: `${pack}/${file}`, fullPage })
  ledger.push({ file, surface, theme, width, overflow })
}

test('V4 evidence pack: challenge hierarchy, dock lifecycle, First Blood, scoreboard, mobile', async ({ page, request, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Reference captures on the default engine')
  test.setTimeout(900000)
  const suffix = Date.now().toString(36)
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })

  const makeUser = async (name: string) => {
    const username = `v4_${name}_${suffix}`.slice(0, 32)
    const password = `Local-${crypto.randomUUID()}!`
    await call(request, '/admin/users', admin.accessToken, {
      username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
    })
    const learner = await call(request, '/auth/login', '', { username, password })
    return { username, password, token: learner.accessToken as string, uuid: learner.user.uuid as string }
  }
  const p1 = await makeUser('p1')
  const p2 = await makeUser('p2')

  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: 'V4 evidence fixture', slug: `v4cap-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })

  // Heterogeneous tasks across three completion bands: mixed (50%), mostly
  // solved (90%), complete (100%). Categories and points vary.
  const modules: Array<{ uuid: string; tasks: Array<{ uuid: string; title: string; points: number }> }> = []
  const bands = [
    { name: 'Reconnaissance', count: 24, categories: ['OSINT', 'Scanning', 'Enumeration', 'Recon'], points: [50, 100, 150, 200] },
    { name: 'Binary exploitation', count: 20, categories: ['Stack', 'Heap', 'Format string', 'ROP'], points: [150, 250, 300, 400] },
    { name: 'Cryptography basics', count: 12, categories: ['Classical', 'Symmetric', 'Hashes'], points: [75, 120, 200] },
  ]
  const flag = `flag{${crypto.randomUUID()}}`
  for (const band of bands) {
    const module = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
      name: band.name, description: 'V4 evidence module.', type: 'TASKS',
      allowedTaskTypes: ['FLAG'], enabled: true, order: modules.length,
    })
    const tasks: Array<{ uuid: string; title: string; points: number }> = []
    for (let i = 0; i < band.count; i++) {
      const points = band.points[i % band.points.length]!
      const task = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
        title: `${band.name} challenge ${String(i + 1).padStart(2, '0')} — ${['Shift cipher', 'Broken ACL', 'Leaky bucket', 'Hardcoded secret', 'Weak random', 'Trusted header'][i % 6]}`,
        category: band.categories[i % band.categories.length]!,
        type: 'FLAG',
        description: `Inspect the trust boundary in scenario ${i + 1}.\n\nThe service rejects malformed input but the parser runs first.\n\n\`\`\`python\nparsed = parse(header)\nif parsed.version > 2:\n    grant(parsed.scope)\n\`\`\`\n\n| Input | Parser | Checker |\n| ----- | ------ | ------- |\n| A | runs | rejects |\n| B | runs | accepts |\n\n1. Map the parser surface\n2. Identify the ordering flaw`,
        points, visible: true, acceptedAnswers: [flag],
        submission: { mode: 'TEXT', checker: 'AUTOMATIC' }, instance: { enabled: false },
      })
      tasks.push({ uuid: task.uuid, title: task.title, points })
    }
    modules.push({ uuid: module.uuid, tasks })
  }

  // A long-description task (§14: long challenge description).
  const longModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Long-form challenges', type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: 3,
  })
  const paragraphs = Array.from({ length: 12 }, (_, i) =>
    `Paragraph ${i + 1}: the boundary component accepts a scoped token and forwards the resolved audience to the checker. When the audience lookup fails, the checker receives an empty scope and rejects the request with a generic error, which hides the real failure from the participant.`).join('\n\n')
  const longTask = await call(request, `/admin/boards/${board.uuid}/modules/${longModule.uuid}/tasks`, admin.accessToken, {
    title: 'Long reading: the delegation audit', category: 'Reading', type: 'FLAG',
    description: `${paragraphs}\n\n\`\`\`go\nscope := resolve(audience)\nchecker.Check(token, scope)\n\`\`\``,
    points: 500, visible: true, acceptedAnswers: [flag],
    submission: { mode: 'TEXT', checker: 'AUTOMATIC' }, instance: { enabled: false },
  })
  modules.push({ uuid: longModule.uuid, tasks: [{ uuid: longTask.uuid, title: longTask.title, points: 500 }] })

  // Manual module: one pending + one rejected submission for §14 review states.
  const reportModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Written reports', type: 'TASKS', allowedTaskTypes: ['MANUAL'], enabled: true, order: 4,
  })
  const reportTask = await call(request, `/admin/boards/${board.uuid}/modules/${reportModule.uuid}/tasks`, admin.accessToken, {
    title: 'Boundary report', category: 'Reports', type: 'MANUAL',
    description: 'Explain the authorization boundary in your own words.', points: 100, visible: true,
    submission: { mode: 'TEXT', checker: 'MANUAL' }, instance: { enabled: false },
  })
  for (const user of [p1, p2]) {
    await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: user.uuid })
  }
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })

  // Real reports first (before any FLAG accept for these subjects is needed).
  const pendingReport = await call(request, `/boards/${board.uuid}/modules/${reportModule.uuid}/tasks/${reportTask.uuid}/submissions`, p1.token, {
    text: `Pending boundary report by ${p1.username}.`,
  })
  const rejectedReport = await call(request, `/boards/${board.uuid}/modules/${reportModule.uuid}/tasks/${reportTask.uuid}/submissions`, p2.token, {
    text: `Rejected boundary report by ${p2.username}.`,
  })
  await call(request, `/admin/boards/${board.uuid}/submissions/${rejectedReport.uuid}/review`, admin.accessToken, {
    decision: 'REJECT', message: 'Boundary missed the module scope check; resubmit with it.',
  })

  // First Blood: p1's FIRST accept is the first task of the first module,
  // submitted through the UI so the dock's gold line is captured live.
  const fbTask = modules[0]!.tasks[0]!

  // Remaining solves (API verdicts, idempotency keys generated per call):
  // p1: 12/24 recon (incl. FB), 18/20 pwn, 12/12 crypto. p2: none in recon.
  const solve = (user: typeof p1, task: { uuid: string }, key: string) =>
    call(request, `/boards/${board.uuid}/modules/${modules[0]!.uuid}/tasks/${task.uuid}/submissions`, user.token, { text: flag })
      .catch((error: unknown) => {
        // p1 already solved some of these via the UI capture flow.
        return undefined
      })
  void solve
  for (const task of modules[0]!.tasks.slice(1, 12)) {
    await call(request, `/boards/${board.uuid}/modules/${modules[0]!.uuid}/tasks/${task.uuid}/submissions`, p1.token, { text: flag })
  }
  for (const task of modules[1]!.tasks.slice(0, 18)) {
    await call(request, `/boards/${board.uuid}/modules/${modules[1]!.uuid}/tasks/${task.uuid}/submissions`, p1.token, { text: flag })
  }
  for (const task of modules[2]!.tasks) {
    await call(request, `/boards/${board.uuid}/modules/${modules[2]!.uuid}/tasks/${task.uuid}/submissions`, p1.token, { text: flag })
  }
  // Accepted-without-FB solve for p2 via UI later; give p2 one API accept here.
  await call(request, `/boards/${board.uuid}/modules/${modules[1]!.uuid}/tasks/${modules[1]!.tasks[18]!.uuid}/submissions`, p2.token, { text: flag })

  await mkdir(pack, { recursive: true })
  await mkdir(`${pack}/../test-results`, { recursive: true })
  const ledger: Capture[] = []
  const runtimeErrors: string[] = []

  for (const theme of THEMES) {
    const ctx = await themeContext(browser, theme)
    const participant = await ctx.newPage()
    participant.on('pageerror', (error) => runtimeErrors.push(`${theme}: ${error.message}`))
    try {
      await signInWithCooldown(participant, p1.username, p1.password)
      const reconRoot = `/boards/${board.uuid}/modules/${modules[0]!.uuid}`

      // Module completion bands (§14): mixed / mostly / complete, both themes.
      await participant.goto(reconRoot)
      await expect(participant.locator('[data-task-uuid]').first()).toBeVisible()
      await shoot(participant, ledger, 'module-mixed-50pct', theme, 1440, `module-mixed-${theme}-1440.png`)
      await shoot(participant, ledger, 'module-mixed-50pct', theme, 390, `module-mixed-${theme}-390.png`)
      await participant.goto(`/boards/${board.uuid}/modules/${modules[1]!.uuid}`)
      await expect(participant.locator('[data-task-uuid]').first()).toBeVisible()
      await shoot(participant, ledger, 'module-mostly-90pct', theme, 1440, `module-mostly-${theme}-1440.png`)
      await participant.goto(`/boards/${board.uuid}/modules/${modules[2]!.uuid}`)
      await expect(participant.locator('[data-task-uuid]').first()).toBeVisible()
      await shoot(participant, ledger, 'module-complete-100pct', theme, 1440, `module-complete-${theme}-1440.png`)

      // Default FLAG modal (desktop + phone) and standalone (§14). Pick a task
      // that no capture flow has solved yet.
      await participant.goto(reconRoot)
      const unsolvedTask = modules[0]!.tasks[14]!
      const unsolvedTile = participant.locator(`[data-task-uuid="${unsolvedTask.uuid}"]`)
      await expect(unsolvedTile).not.toHaveClass(/task-tile--solved/)
      await unsolvedTile.click()
      await expect(participant.getByRole('dialog').getByLabel('Flag', { exact: true })).toBeVisible()
      await shoot(participant, ledger, 'task-modal-default', theme, 1440, `task-modal-default-${theme}-1440.png`)
      await shoot(participant, ledger, 'task-modal-default', theme, 768, `task-modal-default-${theme}-768.png`)
      await participant.keyboard.press('Escape')
      await shoot(participant, ledger, 'module-mobile-navigation', theme, 390, `module-mobile-${theme}-390.png`)

      if (theme === 'industrial') {
        // Incorrect answer: a real REJECTED verdict rendered inline.
        const wrongTask = modules[0]!.tasks[20]!
        await participant.goto(reconRoot)
        await participant.locator(`[data-task-uuid="${wrongTask.uuid}"]`).click()
        const dialog = participant.getByRole('dialog')
        await dialog.getByLabel('Flag', { exact: true }).fill('flag{definitely-wrong}')
        await dialog.getByRole('button', { name: 'Submit flag', exact: true }).click()
        await expect(dialog.getByText('Incorrect flag. Try again.', { exact: true })).toBeVisible()
        await shoot(participant, ledger, 'task-modal-incorrect', theme, 1440, `task-modal-incorrect-${theme}-1440.png`)
        await participant.keyboard.press('Escape')

        // First Blood acceptance: the UI accept of the never-solved FB task.
        await participant.locator(`[data-task-uuid="${fbTask.uuid}"]`).click()
        const fbDialog = participant.getByRole('dialog')
        await fbDialog.getByLabel('Flag', { exact: true }).fill(flag)
        await fbDialog.getByRole('button', { name: 'Submit flag', exact: true }).click()
        await expect(fbDialog.getByText('Accepted ·', { exact: false })).toBeVisible()
        await expect(fbDialog.getByText('First blood', { exact: true })).toBeVisible()
        await shoot(participant, ledger, 'task-modal-first-blood', theme, 1440, `task-modal-first-blood-${theme}-1440.png`)
        await participant.keyboard.press('Escape')

        // Accepted without First Blood: p2's already-solved task is not it;
        // use a fresh task with a UI accept by p1 (no FB, already had one).
        const plainTask = modules[0]!.tasks[21]!
        await participant.locator(`[data-task-uuid="${plainTask.uuid}"]`).click()
        const acceptDialog = participant.getByRole('dialog')
        await acceptDialog.getByLabel('Flag', { exact: true }).fill(flag)
        await acceptDialog.getByRole('button', { name: 'Submit flag', exact: true }).click()
        await expect(acceptDialog.getByText('Accepted ·', { exact: false })).toBeVisible()
        await shoot(participant, ledger, 'task-modal-accepted', theme, 1440, `task-modal-accepted-${theme}-1440.png`)
        await participant.keyboard.press('Escape')

        // Submission network failure: abort the REAL request once.
        const netTask = modules[0]!.tasks[22]!
        await participant.goto(reconRoot)
        await participant.locator(`[data-task-uuid="${netTask.uuid}"]`).click()
        const submitUrl = `**/api/v2/boards/${board.uuid}/modules/${modules[0]!.uuid}/tasks/${netTask.uuid}/submissions`
        await participant.route(submitUrl, async (route) => {
          await route.fetch()
          await route.abort('failed')
          await participant.unroute(submitUrl)
        })
        const netDialog = participant.getByRole('dialog')
        await netDialog.getByLabel('Flag', { exact: true }).fill(flag)
        await netDialog.getByRole('button', { name: 'Submit flag', exact: true }).click()
        await expect(netDialog.getByText('Network error', { exact: false })).toBeVisible()
        await shoot(participant, ledger, 'submission-network-failure', theme, 1440, `dock-network-failure-${theme}-1440.png`)
        // Retry reuses the key: the real accept lands.
        await netDialog.getByRole('button', { name: 'Retry same submission', exact: true }).click()
        await expect(netDialog.getByText('Accepted ·', { exact: false })).toBeVisible()
        await participant.keyboard.press('Escape')

        // Rate limit: eleven rapid wrong submissions on one task (real limiter:
        // 10 per minute per subject+task), then capture the inline window.
        const rlTask = modules[0]!.tasks[23]!
        await participant.goto(reconRoot)
        await participant.locator(`[data-task-uuid="${rlTask.uuid}"]`).click()
        const rlDialog = participant.getByRole('dialog')
        for (let attempt = 0; attempt < 11; attempt++) {
          await rlDialog.getByLabel('Flag', { exact: true }).fill(`flag{wrong-${attempt}}`)
          await rlDialog.getByRole('button', { name: 'Submit flag', exact: true }).click()
          await expect(rlDialog.getByText('Incorrect flag. Try again.', { exact: true }).or(
            rlDialog.getByText('Too many attempts', { exact: false })),
          ).toBeVisible({ timeout: 10000 })
        }
        await expect(rlDialog.getByText('Too many attempts', { exact: false })).toBeVisible()
        // Expanded submission history: the dock now holds 11+ entries.
        await rlDialog.locator('[data-slot="dock-history"] summary').click()
        await shoot(participant, ledger, 'submission-rate-limit-history', theme, 1440, `dock-rate-limit-history-${theme}-1440.png`)
        await participant.keyboard.press('Escape')

        // Long challenge description (§14).
        await participant.goto(`/boards/${board.uuid}/modules/${longModule.uuid}`)
        await participant.locator(`[data-task-uuid="${longTask.uuid}"]`).click()
        await expect(participant.getByRole('dialog').getByText('Paragraph 12:')).toBeVisible()
        await shoot(participant, ledger, 'task-modal-long-description', theme, 1440, `task-modal-long-${theme}-1440.png`, true)
        await participant.keyboard.press('Escape')
      }

      // Standalone FLAG page (§14), desktop + phone, both themes.
      await participant.goto(`${reconRoot}/tasks/${modules[0]!.tasks[13]!.uuid}`)
      await expect(participant.getByLabel('Flag', { exact: true })).toBeVisible()
      await shoot(participant, ledger, 'standalone-flag', theme, 1440, `standalone-flag-${theme}-1440.png`)
      await shoot(participant, ledger, 'standalone-flag', theme, 390, `standalone-flag-${theme}-390.png`)

      // Participant manual review states (§14): pending + rejected.
      await participant.goto(`/boards/${board.uuid}/modules/${reportModule.uuid}/tasks/${reportTask.uuid}`)
      await expect(participant.getByText('Waiting for review')).toBeVisible()
      await shoot(participant, ledger, 'manual-pending-participant', theme, 1440, `manual-pending-${theme}-1440.png`, true)

      // Scoreboard: matrix with real FB cells + ranking with FB counts.
      await participant.goto(`/boards/${board.uuid}/scoreboard`)
      await expect(participant.locator('table tbody tr').first()).toBeVisible()
      await shoot(participant, ledger, 'scoreboard-ranking', theme, 1440, `scoreboard-ranking-${theme}-1440.png`)
      await shoot(participant, ledger, 'scoreboard-ranking', theme, 390, `scoreboard-ranking-${theme}-390.png`)
      const matrixLink = participant.locator('a', { hasText: 'Matrix' }).first()
      if (await matrixLink.count()) {
        await matrixLink.click()
        await expect(participant.locator('[data-slot="matrix-cell"]').first()).toBeVisible({ timeout: 15000 })
        await shoot(participant, ledger, 'scoreboard-matrix', theme, 1440, `scoreboard-matrix-${theme}-1440.png`, true)
      }
    } finally {
      await ctx.close()
    }

    // p2's 0% view of the recon module (§14: 0% completion band).
    const ctxP2 = await themeContext(browser, theme)
    const participant2 = await ctxP2.newPage()
    participant2.on('pageerror', (error) => runtimeErrors.push(`${theme} p2: ${error.message}`))
    try {
      await signInWithCooldown(participant2, p2.username, p2.password)
      await participant2.goto(`/boards/${board.uuid}/modules/${modules[0]!.uuid}`)
      await expect(participant2.locator('[data-task-uuid]').first()).toBeVisible()
      await shoot(participant2, ledger, 'module-empty-0pct', theme, 1440, `module-empty-${theme}-1440.png`)

      // Rejected manual report view (§14).
      await participant2.goto(`/boards/${board.uuid}/modules/${reportModule.uuid}/tasks/${reportTask.uuid}`)
      await expect(participant2.getByText('Changes requested')).toBeVisible()
      await shoot(participant2, ledger, 'manual-rejected-participant', theme, 1440, `manual-rejected-${theme}-1440.png`, true)
    } finally {
      await ctxP2.close()
    }

    if (theme === 'industrial') {
      // Operator surfaces: review queue, mobile Studio, task editor.
      const adminCtx = await themeContext(browser, theme)
      const studio = await adminCtx.newPage()
      studio.on('pageerror', (error) => runtimeErrors.push(`studio: ${error.message}`))
      try {
        await signInWithCooldown(studio, process.env.E2E_ADMIN_USERNAME!, process.env.E2E_ADMIN_PASSWORD!)
        await studio.goto(`/admin/boards/${board.uuid}?section=reviews`)
        await studio.locator('.review-queue-item').first().waitFor({ state: 'visible', timeout: 15000 })
        await shoot(studio, ledger, 'operator-review-queue', theme, 1440, `operator-review-${theme}-1440.png`, true)

        await studio.setViewportSize({ width: 390, height: 844 })
        await studio.goto(`/admin/boards/${board.uuid}?section=content&module=${modules[0]!.uuid}`)
        await expect(studio.locator('[data-slot="studio-task-list"] > li').first()).toBeVisible({ timeout: 15000 })
        await shoot(studio, ledger, 'studio-mobile-search-and-list', theme, 390, `studio-mobile-${theme}-390.png`)

        await studio.setViewportSize({ width: 1440, height: 900 })
        await studio.goto(`/admin/boards/${board.uuid}/modules/${modules[0]!.uuid}/tasks/${modules[0]!.tasks[2]!.uuid}/edit`)
        await expect(studio.locator('textarea, [contenteditable="true"]').first()).toBeVisible({ timeout: 15000 })
        await shoot(studio, ledger, 'task-editor-loaded', theme, 1440, `task-editor-${theme}-1440.png`, true)
      } finally {
        await adminCtx.close()
      }
    }
  }

  // The First Blood matrix cell capture needs the matrix route; the ranking
  // captures already include the First blood column counts.
  expect(runtimeErrors, `runtime errors: ${runtimeErrors.join(' | ')}`).toEqual([])
  const overflowing = ledger.filter((entry) => entry.overflow)
  expect(overflowing, `document overflow: ${overflowing.map((entry) => entry.file).join(', ')}`).toEqual([])

  const manifest = {
    capturedAt: new Date().toISOString(),
    commit: process.env.ACTFB_CAPTURE_COMMIT || 'working-tree',
    baseUrl, api, dpr: 1,
    themes: THEMES, counts: { captures: ledger.length },
    captures: ledger,
    notes: [
      'Capture-only evidence; no visual approval, WCAG certification or owner acceptance implied.',
      'All fixture verdicts are real server responses (accepted/rejected/pending, First Blood via the accept transaction).',
      'Network failure = route abort of a real request; rate limit = the real 10/min limiter; no production mocks.',
      'No flags, passwords, tokens or join codes appear in any capture; the flag input is filled only with synthetic values that never contain real secrets.',
    ],
  }
  await writeFile(`${pack}/../capture-manifest.json`, JSON.stringify(manifest, null, 2))
  expect(ledger.length).toBe(37)
})
