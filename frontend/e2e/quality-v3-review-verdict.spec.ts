import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { loginRequest, signInWithCooldown } from './lib/signIn'

/**
 * Review-verdict end-to-end journey: a real participant submits manual reports,
 * a real operator reads the evidence in the review queue and issues one accept
 * and one reject verdict, and the participant sees the authoritative verdicts,
 * reviewer messages, awarded score and their own submitted text. Nothing is
 * mocked: fixture, submissions and verdicts go through the disposable backend.
 */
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

/** Submit a manual report from the real standalone task page. */
async function submitReport(page: Page, standalonePath: string, text: string) {
  await page.goto(standalonePath)
  await page.getByLabel('Submission text', { exact: true }).fill(text)
  await page.getByRole('button', { name: 'Submit for review', exact: true }).click()
  // The form shows the authoritative server outcome; only that proves the write.
  await expect(page.getByText('Awaiting review', { exact: true })).toBeVisible()
}

test('manual verdict journey: operator accepts and rejects, participant sees verdicts, score and own text', async ({ page, request, browser }, info) => {
  test.skip(info.project.name !== 'chromium', 'Real-browser verdict journey')
  test.setTimeout(180000)
  const suffix = Date.now().toString(36)
  const username = `rvw_${suffix}`
  const password = `Local-${crypto.randomUUID()}!`
  const admin = await call(request, '/auth/login', '', {
    username: process.env.E2E_ADMIN_USERNAME, password: process.env.E2E_ADMIN_PASSWORD,
  })
  await call(request, '/admin/users', admin.accessToken, {
    username, password, email: `${username}@actfb.test`, emailVerified: true, roles: ['user'],
  })
  const learner = await call(request, '/auth/login', '', { username, password })
  const board = await call(request, '/admin/boards', admin.accessToken, {
    name: 'V3 Review verdicts', slug: `rvw-${suffix}`, participationMode: 'INDIVIDUAL',
    visibility: 'PUBLIC', registrationMode: 'OPEN', rating: { visibility: 'PUBLIC' },
  })
  const module = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Written reports', type: 'TASKS', allowedTaskTypes: ['MANUAL'], enabled: true, order: 0,
  })
  const reportA = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
    title: 'Boundary report', category: 'Reports', type: 'MANUAL',
    description: 'Explain the authorization boundary in your own words.', points: 100, visible: true,
    submission: { mode: 'TEXT', checker: 'MANUAL' }, instance: { enabled: false },
  })
  const reportB = await call(request, `/admin/boards/${board.uuid}/modules/${module.uuid}/tasks`, admin.accessToken, {
    title: 'Hardening report', category: 'Reports', type: 'MANUAL',
    description: 'Propose one hardening measure for the boundary.', points: 60, visible: true,
    submission: { mode: 'TEXT', checker: 'MANUAL' }, instance: { enabled: false },
  })
  await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: learner.user.uuid })
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })

  const textA = `The boundary check enforces module scope before reads. Marker ${suffix}-A.`
  const textB = `A hardening measure is least privilege on module reads. Marker ${suffix}-B.`
  await signInWithCooldown(page, username, password)
  await submitReport(page, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${reportA.uuid}`, textA)
  await submitReport(page, `/boards/${board.uuid}/modules/${module.uuid}/tasks/${reportB.uuid}`, textB)

  // The participant sees the pending state and their own submitted report text.
  await expect(page.locator('table tbody tr').first()).toContainText('Needs review')
  await page.getByText('Your submitted response', { exact: false }).first().click()
  await expect(page.locator('[data-slot="submitted-response"]')).toContainText(`Marker ${suffix}-B`)
  await page.screenshot({ path: `${evidence}/review-verdict/participant-pending.png`, fullPage: true })

  // Operator: the review queue shows real names, never raw UUIDs.
  const adminContext = await browser.newContext({ baseURL: process.env.E2E_BASE_URL, viewport: { width: 1440, height: 900 } })
  const studio = await adminContext.newPage()
  try {
    await signInWithCooldown(studio, process.env.E2E_ADMIN_USERNAME!, process.env.E2E_ADMIN_PASSWORD!)
    await studio.goto(`/admin/boards/${board.uuid}?section=reviews`)
    const queue = studio.locator('.review-queue-item')
    await expect(queue).toHaveCount(2)
    await expect(queue.first()).toContainText('Needs review')
    await expect(queue.first()).toContainText('Written reports')
    const pageText = await studio.locator('main').textContent()
    expect(pageText).not.toContain(reportA.uuid)
    expect(pageText).not.toContain(reportB.uuid)
    // A board without pentest modules has an empty second source, not a
    // permanent partial-load failure (backend regression covered in Go).
    await expect(studio.getByText('Some submissions could not be loaded')).toHaveCount(0)

    // Verdicts are decided per report, not per queue order: open each queue
    // item and identify it by its unique submitted marker, then act on the
    // evidence. The resolved task title must appear, never a raw UUID.
    const decide = async (taskTitle: string, marker: string, decision: 'Accept…' | 'Reject…', message: string) => {
      const items = studio.locator('.review-queue-item')
      const count = await items.count()
      for (let index = 0; index < count; index += 1) {
        await items.nth(index).click()
        // The evidence read is asynchronous; give it a bounded chance to
        // render before deciding this item is a different submission.
        const markerVisible = await studio.getByText(marker, { exact: false })
          .waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false)
        if (!markerVisible) continue
        await expect(studio.locator('.review-detail').getByText(taskTitle, { exact: false }).first()).toBeVisible()
        await expect(studio.getByRole('button', { name: 'Accept…', exact: true })).toBeVisible()
        await studio.screenshot({ path: `${evidence}/review-verdict/operator-evidence-${decision.slice(0, -1).toLowerCase()}.png`, fullPage: true })
        await studio.getByRole('button', { name: decision, exact: true }).click()
        const dialog = studio.getByRole('dialog', { name: `${decision.slice(0, -1)} this submission?` })
        await expect(dialog).toBeVisible()
        // Cancel first: no write may happen on cancel.
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(dialog).toHaveCount(0)
        await studio.getByRole('button', { name: decision, exact: true }).click()
        await dialog.getByLabel('Review message (optional)').fill(message)
        await dialog.getByRole('button', { name: `Confirm ${decision.slice(0, -1).toLowerCase()}`, exact: true }).click()
        await expect(studio.getByText(`${decision.slice(0, -1)}ed by the server`, { exact: true })).toBeVisible()
        return
      }
      throw new Error(`queue item for ${taskTitle} not found`)
    }
    await decide('Boundary report', `Marker ${suffix}-A`, 'Reject…',
      'Boundary missed the module scope check; resubmit with it.')
    await decide('Hardening report', `Marker ${suffix}-B`, 'Accept…', 'Clear explanation, full credit.')
    await expect(studio.getByText('60 points awarded', { exact: false })).toBeVisible()
    await studio.screenshot({ path: `${evidence}/review-verdict/operator-verdicts.png`, fullPage: true })
  } finally {
    await adminContext.close()
  }

  // Participant sees the authoritative verdicts, messages, score and own text.
  await page.goto(`/boards/${board.uuid}/modules/${module.uuid}/tasks/${reportA.uuid}`)
  const rejectedRow = page.locator('table tbody tr').first()
  await expect(rejectedRow).toContainText('Rejected')
  await expect(rejectedRow).toContainText('Boundary missed the module scope check')
  await page.getByText('Your submitted response', { exact: false }).first().click()
  await expect(page.locator('[data-slot="submitted-response"]')).toContainText(`Marker ${suffix}-A`)
  await page.screenshot({ path: `${evidence}/review-verdict/participant-rejected.png`, fullPage: true })

  await page.goto(`/boards/${board.uuid}/modules/${module.uuid}/tasks/${reportB.uuid}`)
  const acceptedRow = page.locator('table tbody tr').first()
  await expect(acceptedRow).toContainText('Accepted')
  await expect(acceptedRow).toContainText('60')
  await expect(acceptedRow).toContainText('Clear explanation, full credit.')
  await page.screenshot({ path: `${evidence}/review-verdict/participant-accepted.png`, fullPage: true })

  // Authoritative server state: exactly one award, scoreboard consistent.
  const me = await call(request, `/boards/${board.uuid}/me`, learner.accessToken)
  expect(me.score).toBe(60)
  const matrix = await call(request, `/boards/${board.uuid}/scoreboard/matrix`, learner.accessToken)
  expect(matrix.items[0].score).toBe(60)
  expect(JSON.stringify(matrix)).not.toContain(textA)
})
