import { expect, test, type Page } from '@playwright/test'

const adminUser = process.env.E2E_ADMIN_USERNAME || ''
const adminPass = process.env.E2E_ADMIN_PASSWORD || ''
const studentUser = process.env.E2E_STUDENT_USERNAME || ''
const studentPass = process.env.E2E_STUDENT_PASSWORD || ''
const outsiderUser = process.env.E2E_OUTSIDER_USERNAME || ''
const outsiderPass = process.env.E2E_OUTSIDER_PASSWORD || ''
const scorerUser = process.env.E2E_SCORER_USERNAME || ''
const scorerPass = process.env.E2E_SCORER_PASSWORD || ''
const flag = process.env.E2E_FLAG || ''

test.describe('P1 board to flag to score', () => {
  test.skip(
    !adminUser || !adminPass || !studentUser || !studentPass || !outsiderUser || !outsiderPass || !scorerUser || !scorerPass || !flag,
    'E2E_* fixture credentials and E2E_FLAG must be provided by the isolated runner',
  )

  test('admin publishes a FLAG task and a separate student joins, submits, and sees history/score', async ({ browser }, testInfo) => {
    const slug = `e2e-${Date.now().toString(36)}`
    const boardName = `E2E Board ${slug}`
    const moduleName = `E2E Tasks ${slug}`
    const taskTitle = `E2E Flag ${slug}`

    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const studentContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const outsiderContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const scorerContext = await browser.newContext({ viewport: { width: 1280, height: 900 } })

    try {
      const adminPage = await adminContext.newPage()
      await signIn(adminPage, adminUser, adminPass)

      // A private board that an outsider cannot read. Under the canonical model
      // that is "Selected audiences" with a group the outsider is not in, so
      // create the group and add only the solver first.
      const adminToken = await freshToken(adminPage)
      const group = await apiCall(adminPage, adminToken, 'POST', '/api/v2/admin/access-groups', {
        name: `P1 Group ${slug}`,
      })
      const solverUser = await apiCall(
        adminPage,
        adminToken,
        'GET',
        `/api/v2/admin/user-search?query=${encodeURIComponent(studentUser)}&limit=5&offset=0`,
      )
      const solverEntry = (solverUser.items as Array<Record<string, unknown>>)[0]
      const scorerLookup = await apiCall(
        adminPage,
        adminToken,
        'GET',
        `/api/v2/admin/user-search?query=${encodeURIComponent(scorerUser)}&limit=5&offset=0`,
      )
      const scorerEntry = (scorerLookup.items as Array<Record<string, unknown>>)[0]
      for (const entry of [solverEntry, scorerEntry]) {
        await apiCall(adminPage, adminToken, 'POST', `/api/v2/admin/access-groups/${group.uuid as string}/members`, {
          userUuid: entry.uuid,
        })
      }

      await adminPage.goto('/admin/boards')
      // The create control is a link to the dedicated /admin/boards/new page.
      await adminPage.getByRole('link', { name: 'Create board' }).first().click()
      await adminPage.locator('#board-name').fill(boardName)
      // The slug lives in the Advanced section and is auto-generated from the
      // name until the organizer edits it.
      await adminPage.getByText('Advanced', { exact: true }).click()
      await adminPage.locator('#board-slug').fill(slug)
      // The description is raw Markdown, so it is authored in the editor's
      // Source mode. The visual editor parses formatting and does not accept
      // Markdown syntax typed as plain text.
      await adminPage.getByRole('button', { name: 'Source mode' }).click()
      await adminPage.locator('#board-description').fill('Private individual board created by real-browser E2E.')
      // Exactly one access control: choose the audience mode and its group.
      await adminPage.getByRole('radio', { name: /Selected audiences/ }).check()
      await adminPage
        .locator('label')
        .filter({ hasText: `P1 Group ${slug}` })
        .getByRole('checkbox')
        .check()
      await adminPage.getByRole('button', { name: 'Create board' }).click()
      // Saving navigates to the board's settings route on the real API result.
      await expect(adminPage).toHaveURL(new RegExp(`/admin/boards/[0-9a-f-]{36}/settings`))
      const boardUuid = adminPage.url().split('/').filter(Boolean).at(-2) as string
      expect(boardUuid).toMatch(/^[0-9a-f-]{36}$/)

      // Modules are created from the Studio content section's dedicated page.
      await adminPage.goto(`/admin/boards/${boardUuid}?section=content`)
      await adminPage.getByRole('link', { name: 'Create module' }).first().click()
      await adminPage.locator('#module-name').fill(moduleName)
      await adminPage.getByRole('button', { name: 'Create module' }).click()
      await expect(adminPage).toHaveURL(new RegExp(`/admin/boards/${boardUuid}/modules/[0-9a-f-]{36}/edit`))
      const moduleUuid = adminPage.url().split('/').filter(Boolean).at(-2) as string
      expect(moduleUuid).toMatch(/^[0-9a-f-]{36}$/)

      // Tasks are authored on their own page with content/submission tabs, then
      // published from the Studio task list menu.
      await adminPage.goto(`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/new`)
      await adminPage.locator('#task-title').fill(taskTitle)
      await adminPage.locator('#task-category').fill('web')
      await adminPage.getByRole('button', { name: 'Source mode' }).click()
      await adminPage.locator('#task-description').fill('Real-browser E2E flag task.')
      await adminPage.getByRole('tab', { name: 'Submission' }).click()
      await adminPage.locator('#task-answers').fill(flag)
      // A new task is saved as a hidden draft first.
      await adminPage.getByRole('button', { name: 'Save draft' }).click()
      await expect(adminPage).toHaveURL(new RegExp(`/tasks/[0-9a-f-]{36}/edit`))
      const taskUuid = adminPage.url().split('/').filter(Boolean).at(-2) as string
      expect(taskUuid).toMatch(/^[0-9a-f-]{36}$/)

      // Publishing the task is the separate, explicit step: the row's action
      // menu opens a confirmation with a "Publish task" button.
      await adminPage.goto(`/admin/boards/${boardUuid}?section=content&module=${moduleUuid}`)
      // The studio renders a desktop table AND a mobile compact list; only
      // one menu trigger is visible, and role locators exclude hidden nodes.
      const taskMenu = adminPage.getByRole('button', { name: `More actions for ${taskTitle}` })
      await expect(taskMenu).toBeVisible()
      await taskMenu.click()
      const publishItem = adminPage.getByRole('menuitem', { name: 'Publish…' })
      await expect(publishItem).toBeVisible()
      await publishItem.click()
      const confirmButton = adminPage.getByRole('button', { name: 'Publish task' })
      await expect(confirmButton).toBeVisible()
      await confirmButton.click()
      // The row's State cell swaps from Draft to the published check.
      const stateCell = adminPage
        .locator(`[data-task-uuid="${taskUuid}"]`)
        .locator('xpath=ancestor-or-self::*[contains(@class,"hover:bg-muted") or self::li]')
        .first()
      await expect(stateCell).toContainText('Published', { timeout: 15000 })

      // Board lifecycle actions sit behind a collapsed disclosure by design,
      // on the settings section.
      await adminPage.goto(`/admin/boards/${boardUuid}?section=settings`)
      await adminPage.getByRole('button', { name: 'Show lifecycle actions' }).click()
      const lifecycle = adminPage.getByRole('region', { name: 'Lifecycle' })
      await lifecycle.getByRole('button', { name: 'Publish', exact: true }).click()
      await expect(adminPage.getByText('Active', { exact: true }).first()).toBeVisible()

      // Enrollment is code-only: the organizer issues one code for the solvers.
      const joinCode = String(
        (await apiCall(adminPage, adminToken, 'POST', `/api/v2/admin/boards/${boardUuid}/join-code`, {})).code,
      )

      let solverPage: Page | undefined
      const studentPage = await studentContext.newPage()
      await signIn(studentPage, studentUser, studentPass)
      await studentPage.goto('/boards')
      await studentPage.getByRole('button', { name: 'Join a board' }).click()
      await studentPage.locator('#join-board-code').fill(joinCode)
      await studentPage.getByRole('button', { name: 'Join', exact: true }).click()
      await expect(studentPage).toHaveURL(new RegExp(`/boards/${boardUuid}$`))

      await studentPage.getByRole('link', { name: new RegExp(moduleName) }).click()
      await studentPage.getByRole('link', { name: new RegExp(taskTitle) }).click()

      // Phone viewport: the flag field and submit control must remain visible.
      await expect(studentPage.getByLabel('Flag', { exact: true })).toBeVisible()
      await expect(studentPage.getByRole('button', { name: 'Submit flag' })).toBeVisible()
      const overflow = await studentPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
      expect(overflow).toBe(false)
      await studentPage.screenshot({ path: testInfo.outputPath('task-mobile.png'), fullPage: true })

      await studentPage.getByLabel('Flag', { exact: true }).fill(flag)
      await studentPage.getByRole('button', { name: 'Submit flag' }).click()
      await expect(studentPage.getByText('Accepted', { exact: false }).first()).toBeVisible()
      await expect(studentPage.getByText('Accepted · +100 points')).toBeVisible()
      // FLAG history is the collapsible dock list, not a generic table.
      await studentPage.locator('[data-slot="dock-history"] summary').click()
      await expect(studentPage.locator('[data-slot="dock-history"]')).toContainText('Accepted')
      await expect(studentPage.getByRole('link', { name: 'Manage board' })).toHaveCount(0)
      await expect(studentPage.getByRole('link', { name: 'Staff & access' })).toHaveCount(0)

      solverPage = await scorerContext.newPage()
      await signIn(solverPage, scorerUser, scorerPass)
      await solverPage.goto('/boards')
      await solverPage.getByRole('button', { name: 'Join a board' }).click()
      await solverPage.locator('#join-board-code').fill(joinCode)
      await solverPage.getByRole('button', { name: 'Join', exact: true }).click()
      await expect(solverPage).toHaveURL(new RegExp(`/boards/${boardUuid}$`))
      await solverPage.getByRole('link', { name: new RegExp(moduleName) }).click()
      await solverPage.getByRole('link', { name: new RegExp(taskTitle) }).click()
      await solverPage.getByLabel('Flag', { exact: true }).fill(flag)
      await solverPage.getByRole('button', { name: 'Submit flag' }).click()
      await expect(solverPage.locator('[data-slot="dock-verdict"]')).toContainText('Accepted')
      await solverPage.goto(`/boards/${boardUuid}/scoreboard`)
      await expect(solverPage.getByRole('row', { name: new RegExp(scorerUser) })).toContainText('100')
      await expect(solverPage.getByRole('row', { name: new RegExp(studentUser) })).toContainText('100')

      const outsiderPage = await outsiderContext.newPage()
      await signIn(outsiderPage, outsiderUser, outsiderPass)
      await outsiderPage.goto(`/boards/${boardUuid}`)
      await expect(outsiderPage.getByText('This board requires access')).toBeVisible()
      await expect(outsiderPage.getByText(taskTitle, { exact: true })).toHaveCount(0)
      await expect(outsiderPage.getByRole('link', { name: 'Manage board' })).toHaveCount(0)
    } finally {
      await adminContext.close()
      await studentContext.close()
      await outsiderContext.close()
      await scorerContext.close()
    }
  })
})

async function freshToken(page: Page): Promise<string> {
  const response = await page.request.post(`${baseUrl()}/api/v2/auth/refresh`, {
    headers: { Origin: baseUrl() },
  })
  expect(response.ok()).toBeTruthy()
  return ((await response.json()) as { accessToken: string }).accessToken
}

async function apiCall(
  page: Page,
  token: string,
  method: string,
  path: string,
  data?: unknown,
): Promise<Record<string, unknown>> {
  const response = await page.request.fetch(`${baseUrl()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.ok()) {
    throw new Error(`${method} ${path} -> ${response.status()} ${await response.text()}`)
  }
  if (response.status() === 204) return {}
  const raw = await response.text()
  if (raw.trim() === '') return {}
  return JSON.parse(raw) as Record<string, unknown>
}

function baseUrl(): string {
  return process.env.E2E_BASE_URL || 'http://127.0.0.1:5173'
}

async function signIn(page: Page, username: string, password: string) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto('/sign-in')
    await page.locator('#sign-in-username').fill(username)
    await page.locator('#sign-in-password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    const signedIn = await expect(page).toHaveURL(/\/boards/, { timeout: 8_000 }).then(() => true).catch(() => false)
    if (signedIn) return
    if (attempt === 0) await page.waitForTimeout(61_000)
  }
  await expect(page).toHaveURL(/\/boards/)
}