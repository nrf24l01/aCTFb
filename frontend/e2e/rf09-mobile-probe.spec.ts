import { expect, test, type APIRequestContext } from '@playwright/test'
import { loginRequest, signInWithCooldown } from './lib/signIn'

/**
 * RF09 probe: measures the first category heading's y position at standard
 * viewports on a short-description fixture. Runs only when explicitly gated;
 * writes measurements to stdout as JSON for the release-fix ledger.
 */
test.skip(process.env.ACTFB_RF_PROBE !== '1', 'RF09 measurement probe runs only when explicitly requested')
test.use({ trace: 'off', video: 'off' })
const api = process.env.E2E_API_URL!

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

test('measure first category y at mobile and desktop widths', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'chromium', 'Measurement on the default engine')
  test.setTimeout(240000)
  const suffix = Date.now().toString(36)
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  const username = `rf9_${suffix}`.slice(0, 32)
  const password = `Local-${crypto.randomUUID()}!`
  await call(request, '/admin/users', admin.accessToken, {
    username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
  })
  const learner = await call(request, '/auth/login', '', { username, password })
  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: 'RF09 probe', slug: `rf9-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })
  const module = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Web exploitation', description: 'Explore a category and solve a challenge.',
    type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
  })
  for (let i = 0; i < 12; i++) {
    await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
      title: `Challenge ${String(i + 1).padStart(2, '0')}`,
      category: ['SQL injection', 'Templates', 'XSS'][i % 3],
      type: 'FLAG', description: 'Inspect the trust boundary.', points: 50, visible: true,
      acceptedAnswers: ['flag{x}'], submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
      instance: { enabled: false },
    })
  }
  await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: learner.user.uuid })
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })

  await signInWithCooldown(page, username, password)
  await page.goto(`/boards/${board.uuid}/modules/${module.uuid}`)
  await expect(page.locator('[data-task-uuid]').first()).toBeVisible()

  const measurements: Array<{ width: number; categoryY: number; overflow: boolean }> = []
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: width >= 1024 ? 900 : 812 })
    await page.evaluate(() => scrollTo(0, 0))
    await page.waitForTimeout(120)
    const y = await page.locator('.module-task-group__heading').first().evaluate(
      (element) => element.getBoundingClientRect().top,
    )
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
    measurements.push({ width, categoryY: Math.round(y * 10) / 10, overflow })
  }
  console.log('RF09_MEASUREMENTS ' + JSON.stringify(measurements))
  // Stack outline at 390 for the ledger (temporary diagnostics).
  await page.setViewportSize({ width: 390, height: 812 })
  await page.evaluate(() => scrollTo(0, 0))
  const stack = await page.evaluate(() => {
    const out: Array<[string, number, number]> = []
    for (const child of Array.from(document.querySelectorAll('header > *, main > div > *')).slice(0, 12)) {
      const rect = (child as HTMLElement).getBoundingClientRect()
      out.push([(child as HTMLElement).getAttribute('data-slot') ?? (child as HTMLElement).className?.toString().slice(0, 50) ?? child.tagName, Math.round(rect.top), Math.round(rect.bottom)])
    }
    return out
  })
  console.log('RF09_STACK ' + JSON.stringify(stack))
  // Acceptance: <=300px at 320/390, <=230px at 1440.
  const y320 = measurements.find((m) => m.width === 320)!.categoryY
  const y390 = measurements.find((m) => m.width === 390)!.categoryY
  const y1440 = measurements.find((m) => m.width === 1440)!.categoryY
  expect.soft(y320).toBeLessThanOrEqual(300)
  expect.soft(y390).toBeLessThanOrEqual(300)
  expect(y1440).toBeLessThanOrEqual(230)
})
