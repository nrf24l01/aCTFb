import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { loginRequest } from './lib/signIn'

/**
 * Real-backend resume/arrival journeys (quality-pass-v3, participant arrival):
 * the per-account Continue hint is only ever derived from a successful real
 * participant read, is revalidated server-side before display, and disappears
 * the moment the authoritative endpoints deny the read again.
 *
 *   ACTFB_REDESIGN_E2E=1 \
 *   E2E_BASE_URL=http://127.0.0.1:15187 E2E_API_URL=http://127.0.0.1:18087/api/v2 \
 *   E2E_ADMIN_USERNAME=... E2E_ADMIN_PASSWORD=... \
 *   E2E_CHROMIUM_PATH=/usr/bin/chromium \
 *   bun run test:e2e -- quality-v3-resume.spec.ts
 *
 * No SQL, no request interception, no fabricated state: every transition is
 * caused through the real HTTP API or the real UI.
 */
test.skip(process.env.ACTFB_REDESIGN_E2E !== '1', 'Requires a disposable real backend')
test.use({ trace: 'off', video: 'off', actionTimeout: 20000, navigationTimeout: 30000 })
const api = process.env.E2E_API_URL!
async function call<T>(
  request: APIRequestContext,
  path: string,
  token: string,
  data?: unknown,
  method: 'GET' | 'POST' | 'DELETE' = 'GET',
): Promise<T> {
  const response = path === '/auth/login' ? await loginRequest(request, api + path, data) : await request.fetch(api + path, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data,
  })
  expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
  return response.status() === 204 ? (undefined as T) : ((await response.json()) as T)
}
async function signIn(page: Page, username: string, password: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  // The backend rate-limits logins per IP; honor the surfaced cooldown and
  // retry the same real form instead of failing the journey.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    const landed = await Promise.race([
      page.waitForURL(/\/boards$/, { timeout: 8000 }).then(() => true).catch(() => false),
      page.getByText('Too many attempts').waitFor({ state: 'visible', timeout: 8000 }).then(() => false).catch(() => false),
    ])
    if (landed) return
    await page.waitForTimeout(5000)
    await page.getByLabel('Password').fill(password)
  }
  await expect(page).toHaveURL(/\/boards$/)
}
async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in/)
}

test('continue hint appears from real reads, clears on revocation/deletion, never crosses accounts', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'chromium', 'Real-browser journey')
  test.setTimeout(180000)
  const suffix = Date.now().toString(36)
  const password = `Local-${crypto.randomUUID()}!`
  const admin = await call<{ accessToken: string }>(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  }, 'POST')
  const at = admin.accessToken

  const userA = `v3r_a_${suffix}`
  const userB = `v3r_b_${suffix}`
  for (const user of [userA, userB]) {
    await call(request, '/admin/users', at, {
      username: user, password, email: `${user}@actfb.test`, emailVerified: true, roles: ['user'],
    }, 'POST')
  }

  const board = await call<{ uuid: string }>(request, '/admin/boards', at, {
    name: `V3 Resume ${suffix}`, slug: `v3-resume-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
  }, 'POST')
  const makeModule = async (name: string) =>
    call<{ uuid: string }>(request, `/admin/boards/${board.uuid}/modules`, at, {
      name, description: 'Resume journey module.', type: 'TASKS', allowedTaskTypes: ['FLAG'],
      audienceUuids: [], enabled: true, order: 0,
    }, 'POST')
  const keepModule = await makeModule('Resume keep')
  const dropModule = await makeModule('Resume drop')
  for (const moduleUuid of [keepModule.uuid, dropModule.uuid]) {
    await call(request, `/admin/boards/${board.uuid}/modules/${moduleUuid}/tasks`, at, {
      title: 'Resume task', type: 'FLAG', category: 'misc', description: 'x', points: 10,
      visible: true,
      submission: { mode: 'TEXT', checker: 'AUTOMATIC', text: { required: true, minLength: 1, maxLength: 256 }, files: null },
      acceptedAnswers: ['flag{resume}'], instance: { enabled: false },
    }, 'POST')
  }
  await call(request, `/admin/boards/${board.uuid}/actions`, at, { action: 'PUBLISH' }, 'POST')
  await call(request, `/admin/boards/${board.uuid}/join-code`, at, { code: `RESUME-${suffix}` }, 'POST')

  // 1) A successful real participant read records the hint; the boards page
  //    shows the Continue link only after server-side revalidation. The
  //    enrollment uses the same account's real API session.
  const participantSession = await call<{ accessToken: string }>(request, '/auth/login', '', {
    username: userA, password,
  }, 'POST')
  await call(request, `/boards/${board.uuid}/join`, participantSession.accessToken, { code: `RESUME-${suffix}` }, 'POST')
  await signIn(page, userA, password)
  await page.goto(`/boards/${board.uuid}/modules/${keepModule.uuid}`)
  await expect(page.getByRole('heading', { name: 'Resume keep' })).toBeVisible()
  await page.goto('/boards')
  const continueLink = page.locator('[data-slot="continue-module"]')
  await expect(continueLink).toContainText('Resume keep')
  await expect(continueLink).toHaveAttribute('href', new RegExp(`/boards/${board.uuid}/modules/${keepModule.uuid}$`))

  // 2) The second read supersedes the first: the latest successful participant
  //    read is the single Continue target.
  await page.goto(`/boards/${board.uuid}/modules/${dropModule.uuid}`)
  await expect(page.getByRole('heading', { name: 'Resume drop' })).toBeVisible()
  await page.goto('/boards')
  await expect(page.locator('[data-slot="continue-module"]')).toContainText('Resume drop')

  // 3) The identity switch clears the prior account's store, and a different
  //    account never sees or reads A's hints. Signing back stays cleared.
  await signOut(page)
  await signIn(page, userB, password)
  await expect(page.locator('[data-slot="continue-module"]')).toHaveCount(0)
  await signOut(page)
  await signIn(page, userA, password)
  await expect(page.locator('[data-slot="continue-module"]')).toHaveCount(0)

  // 4) A revoked participation clears the hint: record a fresh read, then
  //    remove the participant through the real admin API.
  await page.goto(`/boards/${board.uuid}/modules/${keepModule.uuid}`)
  await expect(page.getByRole('heading', { name: 'Resume keep' })).toBeVisible()
  await page.goto('/boards')
  await expect(continueLink).toContainText('Resume keep')
  const users = await call<{ items: Array<{ uuid: string; username: string }> }>(
    request, `/admin/users?query=${userA}`, at,
  )
  const found = users.items.find((user) => user.username === userA)
  expect(found, `participant ${userA} must exist`).toBeTruthy()
  await call(request, `/admin/boards/${board.uuid}/participants/${found!.uuid}`, at, undefined, 'DELETE')
  await page.goto('/boards')
  await expect(page.locator('[data-slot="continue-module"]')).toHaveCount(0)

  // 5) A deleted module clears the hint: rejoin through the real API, read the
  //    doomed module, then delete it through the real admin API.
  await call(request, `/boards/${board.uuid}/join`, participantSession.accessToken, { code: `RESUME-${suffix}` }, 'POST')
  await page.goto(`/boards/${board.uuid}/modules/${dropModule.uuid}`)
  await expect(page.getByRole('heading', { name: 'Resume drop' })).toBeVisible()
  await page.goto('/boards')
  await expect(page.locator('[data-slot="continue-module"]')).toContainText('Resume drop')
  await call(request, `/admin/boards/${board.uuid}/modules/${dropModule.uuid}`, at, undefined, 'DELETE')
  await page.goto('/boards')
  await expect(page.locator('[data-slot="continue-module"]')).toHaveCount(0)
})
