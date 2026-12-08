import { expect, test } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

test.skip(process.env.ACTFB_REDESIGN_E2E !== '1', 'Requires the disposable real-backend v3 reference fixture')
test.use({ trace: 'off', video: 'off' })

test('real matrix preserves canonical scores, two-axis pages and pinned keyboard scrolling', async ({ page, request }, info) => {
  test.skip(info.project.name !== 'chromium', 'Measures reference widths explicitly')
  const evidence = resolve(process.env.E2E_V3_EVIDENCE || '../artifacts/quality-v3')
  const { fixture: boardUuid } = JSON.parse(await readFile(`${evidence}/reference-measurements.json`, 'utf8'))
  const api = process.env.E2E_API_URL!
  const login = await request.post(`${api}/auth/login`, {
    data: { username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD },
  })
  expect(login.ok()).toBe(true)
  const admin = await login.json()
  const headers = { Authorization: `Bearer ${admin.accessToken}` }
  const membershipResponse = await request.get(`${api}/boards/${boardUuid}/me`, { headers })
  expect(membershipResponse.ok()).toBe(true)
  if (!(await membershipResponse.json()).joined) {
    const join = await request.post(`${api}/admin/boards/${boardUuid}/participants`, {
      headers, data: { userUuid: admin.user.uuid },
    })
    expect(join.ok()).toBe(true)
  }
  const canonicalResponse = await request.get(`${api}/boards/${boardUuid}/scoreboard/matrix`, { headers })
  expect(canonicalResponse.ok()).toBe(true)
  const canonical = await canonicalResponse.json()
  expect(canonical.columnsTotal).toBe(231)
  expect(canonical.items.some((row: { score: number }) => row.score === 100)).toBe(true)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(process.env.E2E_ADMIN_USERNAME!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/boards$/)
  await page.goto(`/boards/${boardUuid}/scoreboard`)
  const scroll = page.getByRole('region', { name: 'Scoreboard matrix, scrollable in both directions' })
  await expect(scroll).toBeVisible()
  await expect(page.locator('[data-slot="matrix-column"]')).toHaveCount(150)
  await expect(page.locator('[data-slot="matrix-cell"][data-solved="true"]')).toHaveCount(2)
  const taskHeader = page.locator('[data-slot="matrix-column"]').first()
  await taskHeader.getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(taskHeader).toHaveAttribute('aria-sort', 'descending')
  await expect(page.locator('[data-slot="matrix-sort-note"]')).toContainText('Board places stay as assigned by the server.')
  await page.keyboard.press('Space')
  await expect(taskHeader).toHaveAttribute('aria-sort', 'ascending')
  await page.keyboard.press('Enter')
  await expect(taskHeader).toHaveAttribute('aria-sort', 'none')
  if (canonical.items.some((row: { subject: { type: string; uuid: string } }) =>
    row.subject.type === 'USER' && row.subject.uuid === admin.user.uuid)) {
    await expect(page.locator('[data-own="true"]')).toContainText('You')
  } else {
    await expect(page.locator('[data-slot="own-place"]')).toContainText('not in the returned matrix page')
  }
  const measurements: unknown[] = []
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    if (width < 1024) {
      // Reload resets the initial view choice: mobile must default to ranking,
      // not retain a previous desktop matrix preference accidentally.
      await page.reload()
      await expect(scroll).toHaveCount(0)
      await page.getByRole('button', { name: 'Matrix', exact: true }).click()
      await expect(scroll).toBeVisible()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const frozen = scroll.locator('tbody [data-frozen="true"]').first()
    const before = await frozen.boundingBox()
    await scroll.focus()
    await scroll.evaluate((element) => { element.scrollLeft = 800 })
    await expect.poll(() => scroll.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
    const after = await frozen.boundingBox()
    expect(Math.abs(after!.x - before!.x), `rank must stay pinned at ${width}px`).toBeLessThanOrEqual(1)
    measurements.push(await scroll.evaluate((element) => ({
      viewport: innerWidth, regionWidth: element.clientWidth, contentWidth: element.scrollWidth,
      scrollLeft: element.scrollLeft, documentOverflow: document.documentElement.scrollWidth > innerWidth,
    })))
    await mkdir(`${evidence}/matrix`, { recursive: true })
    await page.screenshot({ path: `${evidence}/matrix/real-${width}.png` })
  }
  await page.getByRole('button', { name: 'Next tasks', exact: true }).click()
  await expect(page.locator('[data-slot="matrix-column"]')).toHaveCount(81)
  await expect(page.locator('[data-slot="matrix-columns-status"]')).toHaveText('Tasks 151–231 of 231')
  await page.getByRole('button', { name: 'Previous tasks', exact: true }).click()
  await expect(page.locator('[data-slot="matrix-column"]')).toHaveCount(150)
  await writeFile(`${evidence}/matrix/reference-measurements.json`, JSON.stringify({
    fixture: boardUuid, responseBytes: Buffer.byteLength(JSON.stringify(canonical)), measurements,
  }, null, 2))
})

test('real 100/500-subject matrix stress: bounded payload, render and vertical sticky header', async ({ page, request }, info) => {
  test.skip(process.env.E2E_MATRIX_STRESS !== '1' || info.project.name !== 'chromium', 'Explicit disposable-fixture stress gate')
  test.setTimeout(300000)
  const evidence = resolve(process.env.E2E_V3_EVIDENCE || '../artifacts/quality-v3')
  const api = process.env.E2E_API_URL!
  const login = await request.post(`${api}/auth/login`, {
    data: { username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD },
  })
  expect(login.ok()).toBe(true)
  const admin = await login.json()
  const headers = { Authorization: `Bearer ${admin.accessToken}` }
  const password = `Local-${crypto.randomUUID()}!`
  const flag = `flag{${crypto.randomUUID()}}`
  async function post(path: string, data: unknown) {
    const response = await request.post(`${api}${path}`, { headers, data })
    expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
    return response.json()
  }
  const board = await post('/admin/boards', {
    name: 'V3 isolated matrix stress', slug: `v3-stress-${Date.now().toString(36)}`,
    participationMode: 'INDIVIDUAL', visibility: 'PUBLIC', registrationMode: 'OPEN',
    rating: { visibility: 'PUBLIC' },
  })
  const boardUuid = board.uuid
  const module = await post(`/admin/boards/${boardUuid}/modules`, {
    name: 'Stress challenges', type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true, order: 0,
  })
  const tasks: Array<{ uuid: string }> = []
  for (let start = 0; start < 150; start += 4) {
    tasks.push(...await Promise.all(Array.from({ length: Math.min(4, 150 - start) }, (_, index) =>
      post(`/admin/boards/${boardUuid}/modules/${module.uuid}/tasks`, {
        title: `Stress challenge ${String(start + index + 1).padStart(3, '0')}`,
        category: ['Warmup', 'Injection', 'Warmup', 'HTTP'][(start + index) % 4],
        type: 'FLAG', description: 'Disposable performance fixture.', points: 50, visible: true,
        acceptedAnswers: [flag], submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
        instance: { enabled: false },
      }))))
  }
  await post(`/admin/boards/${boardUuid}/participants`, { userUuid: admin.user.uuid })
  await post(`/admin/boards/${boardUuid}/actions`, { action: 'PUBLISH' })
  for (const task of tasks.slice(0, 2)) {
    const accepted = await request.post(`${api}/boards/${boardUuid}/modules/${module.uuid}/tasks/${task.uuid}/submissions`, {
      headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() }, data: { text: flag },
    })
    expect(accepted.ok()).toBe(true)
  }
  const initial = await request.get(`${api}/boards/${boardUuid}/scoreboard/matrix`, { headers })
  expect(initial.ok()).toBe(true)
  let total = (await initial.json()).total
  const measurements: unknown[] = []
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(process.env.E2E_ADMIN_USERNAME!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/boards$/)
  for (const target of [100, 500]) {
    while (total < target) {
      const start = total
      await Promise.all(Array.from({ length: Math.min(4, target - total) }, async (_, index) => {
        const username = `v3bench_${boardUuid.slice(0, 8)}_${start + index}`
        const created = await request.post(`${api}/admin/users`, {
          headers, data: { username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'] },
        })
        expect(created.ok(), `Create disposable subject: HTTP ${created.status()}`).toBe(true)
        const user = await created.json()
        const joined = await request.post(`${api}/admin/boards/${boardUuid}/participants`, {
          headers, data: { userUuid: user.uuid },
        })
        expect(joined.ok()).toBe(true)
      }))
      total += Math.min(4, target - total)
    }
    const requestStart = performance.now()
    const response = await request.get(`${api}/boards/${boardUuid}/scoreboard/matrix`, { headers })
    expect(response.ok()).toBe(true)
    const payload = await response.text()
    const requestMs = performance.now() - requestStart
    const matrix = JSON.parse(payload)
    expect(matrix.total).toBe(target)
    expect(matrix.items).toHaveLength(50)
    expect(matrix.columns).toHaveLength(150)
    expect(matrix.items.some((row: { score: number }) => row.score === 100)).toBe(true)
    const renderStart = performance.now()
    await page.goto(`/boards/${boardUuid}/scoreboard`)
    const scroll = page.getByRole('region', { name: 'Scoreboard matrix, scrollable in both directions' })
    await expect(scroll.locator('tbody tr')).toHaveCount(50)
    await expect(scroll.locator('[data-slot="matrix-cell"]')).toHaveCount(7500)
    const categoryLabels = await scroll.locator('[data-slot="matrix-category-group"]').evaluateAll((headers) =>
      headers.flatMap((header) => Array(Number(header.getAttribute('colspan'))).fill(header.textContent!.trim())))
    expect(categoryLabels).toEqual(matrix.columns.map((column: { category: string }) => column.category))
    const renderMs = performance.now() - renderStart
    const header = scroll.locator('[data-slot="matrix-column"]').first()
    const before = await header.boundingBox()
    await scroll.evaluate((element) => { element.scrollTop = 500 })
    await expect.poll(() => scroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
    const after = await header.boundingBox()
    expect(Math.abs(after!.y - before!.y), 'Task header must stay pinned while scrolling rows').toBeLessThanOrEqual(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    measurements.push({ fixture: boardUuid, subjects: target, returnedRows: 50, returnedColumns: 150, renderedCells: 7500,
      responseBytes: Buffer.byteLength(payload), requestMs, renderMs, fixtureDensity: 'Two real accepted cells; remaining subjects genuinely unsolved' })
    await mkdir(`${evidence}/matrix`, { recursive: true })
    await page.screenshot({ path: `${evidence}/matrix/stress-${target}.png` })
    await writeFile(`${evidence}/matrix/stress-measurements.json`, JSON.stringify(measurements, null, 2))
  }
})
