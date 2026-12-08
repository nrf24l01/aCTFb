import { expect, test, type APIRequestContext } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Real HTTP fixture only. Opt in with an isolated backend; never target production.
test.skip(process.env.ACTFB_REDESIGN_E2E !== '1', 'Requires an isolated real backend')
test.use({ trace: 'off', video: 'off' }) // Request bodies contain write-only fixture flags.
const api = process.env.E2E_API_URL!
const evidence = resolve(process.env.E2E_REDESIGN_EVIDENCE || '../artifacts/redesign-p1')

async function call(request: APIRequestContext, path: string, token: string, data?: unknown) {
  const response = await request.fetch(`${api}${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data,
  })
  expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
  return response.status() === 204 ? undefined : response.json()
}

test('real module workspace, FLAG lifecycle, narrow reflow and reference captures', async ({ page, request }, info) => {
  test.setTimeout(240_000)
  test.skip(info.project.name !== 'chromium', 'This test explicitly exercises all four viewports')
  const suffix = Date.now().toString(36)
  const username = `learner_${suffix}`
  const password = `Local-${crypto.randomUUID()}!`
  const flag = `flag{${crypto.randomUUID()}}`
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  const token = admin.accessToken as string
  await call(request, '/admin/users', token, {
    username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
  })
  const learner = await call(request, '/auth/login', '', { username, password })
  const board = await call(request, '/admin/boards', token, {
    slug: `workspace-${suffix}`, name: 'Web application security',
    description: 'A two-hour solving session.',
    participationMode: 'INDIVIDUAL', registrationMode: 'OPEN', visibility: 'PRIVATE',
    rating: { visibility: 'PUBLIC' },
  })
  const module = await call(request, `/admin/boards/${board.uuid}/modules`, token, {
    name: 'Web exploitation', description: 'Explore a category. Keep your tools open, solve at your own pace.',
    type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
  })
  const root = `/boards/${board.uuid}/modules/${module.uuid}`
  const categories = ['SQL injection', 'Server-side templates', 'Cross-site scripting', 'Authentication', 'Access control', 'HTTP', 'Cryptography', 'Investigation']
  const tasks: Array<{ uuid: string; title: string }> = []
  for (let i = 0; i < 60; i++) {
    const title = i === 0 ? 'Basic SELECT' : i === 1
      ? 'Длинное исследование шаблонов: от первого запроса до обхода ограничений'
      : ['Union SELECT', 'Blind query', 'Session boundary', 'Hidden route', 'Read the response'][i % 5] + ` ${i + 1}`
    const short = 'Inspect the query, find the injection point and submit the flag.\n\n```sql\nSELECT name FROM users WHERE id = 1;\n```'
    const long = Array.from({ length: 14 }, (_, n) =>
      `## Investigation step ${n + 1}\n\nПроверьте границы доверия и запишите наблюдения в своих инструментах. Compare the response to the original request; do not assume that a successful response means authorization.\n\n\`\`\`http\nGET /training/resource?filter=example HTTP/1.1\nHost: lab.example.test\n\`\`\``,
    ).join('\n\n')
    tasks.push(await call(request, `/admin${root}/tasks`, token, {
      title, category: categories[Math.floor(i / 10)], type: 'FLAG', description: i === 1 ? long : short,
      points: (i % 5 + 1) * 50, visible: true,
      submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
      acceptedAnswers: [flag], instance: { enabled: false },
    }))
  }
  const manualModule = await call(request, `/admin/boards/${board.uuid}/modules`, token, {
    name: 'Written analysis', type: 'TASKS', allowedTaskTypes: ['MANUAL'], enabled: true, order: 1,
  })
  const manualRoot = `/boards/${board.uuid}/modules/${manualModule.uuid}`
  const manual = await call(request, `/admin${manualRoot}/tasks`, token, {
    title: 'Explain the trust boundary', category: 'Investigation', type: 'MANUAL',
    description: 'Explain which authorization boundary was crossed.', points: 100, visible: true,
    submission: { mode: 'TEXT', checker: 'MANUAL' }, instance: { enabled: false },
  })
  await call(request, `/admin/boards/${board.uuid}/participants`, token, { userUuid: learner.user.uuid })
  await call(request, `/admin/boards/${board.uuid}/actions`, token, { action: 'PUBLISH' })
  await request.post(`${api}${manualRoot}/tasks/${manual.uuid}/submissions`, {
    headers: { Authorization: `Bearer ${learner.accessToken}`, 'Idempotency-Key': crypto.randomUUID() },
    data: { text: 'The application must verify resource ownership on the server.' },
  }).then(async (response) => {
    expect(response.ok()).toBe(true)
    expect((await response.json()).status).toBe('PENDING_REVIEW')
  })

  await mkdir(evidence, { recursive: true })
  const captures: object[] = []
  const measurements: object[] = []
  async function openStableTask(task: { uuid: string; title: string }, alreadySplit = false) {
    const grid = page.locator('.module-workspace__grid')
    const before = await grid.boundingBox()
    let release!: () => void
    let started!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const requestStarted = new Promise<void>((resolve) => { started = resolve })
    const pattern = `**/api/v2${root}/tasks/${task.uuid}`
    await page.route(pattern, async (route) => {
      started()
      await gate
      await route.continue()
    })
    try {
      await page.locator(`[data-task-uuid="${task.uuid}"]`).click()
      await requestStarted
      const pending = await grid.boundingBox()
      // While the real request is held, only the detail pane may show loading.
      expect(pending).not.toBeNull()
      expect(pending!.width).toBeGreaterThan(0)
      if (alreadySplit) expect(Math.abs(pending!.width - before!.width)).toBeLessThanOrEqual(1)
      release()
      await expect(page.getByRole('heading', { name: task.title, exact: true })).toBeVisible()
      expect(Math.abs((await grid.boundingBox())!.width - pending!.width)).toBeLessThanOrEqual(1)
    } finally {
      release()
      await page.unroute(pattern)
    }
  }
  async function capture(name: string, width: number, theme = 'industrial') {
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate((id) => { document.documentElement.dataset.theme = id }, theme)
    await page.screenshot({ path: `${evidence}/${name}-${width}-${theme}.png`, fullPage: false })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    captures.push({ name, route: new URL(page.url()).pathname, role: 'participant', width, height: 900, theme, fixture: board.uuid })
  }
  async function measureTheme(theme: string) {
    const pairs = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      const roles = [
        ['foreground', 'background'], ['muted-foreground', 'background'],
        ['card-foreground', 'card'], ['primary-foreground', 'primary'],
        ['status-success-ink', 'status-success-surface'],
        ['status-error-ink', 'status-error-surface'],
        ['status-attention-ink', 'status-attention-surface'],
      ]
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
      return roles.map(([ink, surface]) => {
        const a = luminance(rgb(style.getPropertyValue(`--${ink}`)))
        const b = luminance(rgb(style.getPropertyValue(`--${surface}`)))
        return { ink, surface, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) }
      })
    })
    for (const pair of pairs) expect(pair.ratio, `${theme}: ${pair.ink}/${pair.surface}`).toBeGreaterThanOrEqual(4.5)
    measurements.push({ theme, textContrast: pairs })
  }
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/boards$/)
  await page.goto(root)
  await expect(page.getByRole('heading', { name: 'Web exploitation', exact: true })).toBeVisible()
  for (const width of [1440, 1920, 2560, 1024, 390, 320]) {
    await capture('module', width)
    if (width >= 1440) {
      const coverage = await page.locator('.module-task-grid').first().evaluate((element) => {
        const grid = element.getBoundingClientRect()
        const right = Math.max(...Array.from(element.children, (child) => child.getBoundingClientRect().right))
        return {
          gridRight: grid.right, populatedRight: right,
          width: grid.width,
          columns: getComputedStyle(element).gridTemplateColumns.split(' ').length,
        }
      })
      expect(Math.abs(coverage.gridRight - coverage.populatedRight)).toBeLessThanOrEqual(1)
      expect(coverage.width).toBe(width - 48)
      expect(coverage.columns).toBe(width === 1440 ? 6 : width === 1920 ? 8 : 10)
    }
  }
  await measureTheme('industrial')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByLabel('Search loaded task titles and categories').fill('SQL')
  const before = await page.locator('[data-task-uuid]').count()
  expect(before).toBeGreaterThan(0)
  await openStableTask(tasks[0]!)
  await expect(page.getByLabel('Flag', { exact: true })).toBeVisible()
  for (const width of [1440, 1024, 390, 320]) await capture('flag-short', width)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByLabel('Flag', { exact: true }).fill('flag{incorrect}')
  await page.getByRole('button', { name: 'Submit flag', exact: true }).click()
  await expect(page.getByText('Incorrect flag. Try again.')).toBeVisible()
  await capture('flag-rejected', 1440)
  await page.getByLabel('Flag', { exact: true }).fill(flag)
  await page.getByRole('button', { name: 'Submit flag', exact: true }).click()
  await expect(page.getByText('Accepted · +50 points', { exact: true })).toBeVisible()
  await capture('flag-accepted', 1440)
  await page.getByRole('link', { name: 'Close task', exact: true }).click()
  await expect(page.getByLabel('Search loaded task titles and categories')).toHaveValue('SQL')
  expect(await page.locator('[data-task-uuid]').count()).toBe(before)
  await expect(page.locator(`[data-task-uuid="${tasks[0]!.uuid}"]`)).toBeFocused()
  await expect(page.getByText('1/60 solved', { exact: true })).toBeVisible()
  const canonical = await call(request, `/boards/${board.uuid}/me`, learner.accessToken)
  expect(canonical.score).toBe(50)
  await page.goBack()
  await expect(page.getByRole('heading', { name: tasks[0]!.title, exact: true })).toBeVisible()
  await page.goForward()
  await expect(page.getByLabel('Search loaded task titles and categories')).toHaveValue('SQL')
  await page.getByLabel('Search loaded task titles and categories').fill('')
  await page.locator(`[data-task-uuid="${tasks[1]!.uuid}"]`).click()
  await expect(page.getByRole('heading', { name: tasks[1]!.title, exact: true })).toBeVisible()
  for (const width of [1440, 1024, 390, 320]) await capture('flag-long', width)
  await page.reload()
  await expect(page.getByRole('heading', { name: tasks[1]!.title, exact: true })).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole('link', { name: 'Expand task', exact: true }).click()
  await capture('flag-expanded', 1440)
  await page.getByRole('link', { name: 'Show grid', exact: true }).click()
  await page.getByLabel('Flag', { exact: true }).fill(flag)
  await openStableTask(tasks[38]!, true)
  await expect(page.getByLabel('Flag', { exact: true })).toHaveValue('')
  const grid = page.locator('.module-workspace__grid')
  const scrollBefore = await grid.evaluate((element) => element.scrollTop)
  expect(scrollBefore).toBeGreaterThan(0)
  await page.getByLabel('Flag', { exact: true }).fill('flag{incorrect}')
  const refreshed = page.waitForResponse((response) =>
    response.url().includes(`${root}/tasks?`) && response.request().method() === 'GET',
  )
  await page.getByRole('button', { name: 'Submit flag', exact: true }).click()
  await expect(page.getByText('Incorrect flag. Try again.')).toBeVisible()
  await refreshed
  expect(Math.abs(await grid.evaluate((element) => element.scrollTop) - scrollBefore)).toBeLessThanOrEqual(1)
  await page.getByRole('link', { name: 'Close task', exact: true }).click()
  await page.locator(`[data-task-uuid="${tasks[38]!.uuid}"]`).scrollIntoViewIfNeeded()
  const beforeOpen = await grid.evaluate((element) => element.scrollTop)
  expect(beforeOpen).toBeGreaterThan(0)
  // Real response, delayed request: exercise a painted unknown-type/loading state.
  await page.route(`**/api/v2${root}/tasks/${tasks[38]!.uuid}`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300))
    await route.continue()
  })
  await page.locator(`[data-task-uuid="${tasks[38]!.uuid}"]`).click()
  await expect(page.getByRole('heading', { name: tasks[38]!.title, exact: true })).toBeVisible()
  await expect(page.locator(`[data-task-uuid="${tasks[38]!.uuid}"]`)).toBeInViewport()
  await page.unroute(`**/api/v2${root}/tasks/${tasks[38]!.uuid}`)
  await page.getByRole('link', { name: 'Close task', exact: true }).click()
  expect(Math.abs(await grid.evaluate((element) => element.scrollTop) - beforeOpen)).toBeLessThanOrEqual(1)
  await page.goto(`${manualRoot}/tasks/${manual.uuid}`)
  await expect(page.getByText('Needs review', { exact: true }).first()).toBeVisible()
  await capture('manual-pending', 390)
  await page.goto(`${root}/tasks/${crypto.randomUUID()}`)
  await expect(page.getByText('Could not load task', { exact: true })).toBeVisible()
  await capture('task-not-found', 390)
  await page.goto(root)
  await expect(page.getByRole('heading', { name: 'Web exploitation', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 900 })
  await page.getByRole('button', { name: 'Open navigation' }).click()
  await page.getByRole('link', { name: 'Scoreboard', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Scoreboard', exact: true })).toBeVisible()
  await page.goto(root)
  await expect(page.getByRole('heading', { name: 'Web exploitation', exact: true })).toBeVisible()
  await capture('module-alternate', 1440, 'graphite')
  await measureTheme('graphite')
  const persisted = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  expect(persisted).not.toContain(flag)
  expect(persisted).not.toContain(password)
  expect(persisted).not.toContain(learner.accessToken)
  await writeFile(`${evidence}/captures.json`, JSON.stringify({
    baseRevision: process.env.E2E_BASE_REVISION || 'working tree', captures, measurements,
    checks: ['real wrong/correct flag', 'canonical score', 'server progress refetch without grid scroll loss', 'close restores prior grid scroll/focus', 'composer cleared on task switch', 'Back/Forward', 'direct URL reload', 'pending review', 'real 404', 'mobile contextual scoreboard', 'no document overflow', 'no secret browser persistence'],
  }, null, 2))
})
