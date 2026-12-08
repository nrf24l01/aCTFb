import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Real isolated backend only. This spec never mocks or intercepts API responses.
test.skip(
  process.env.ACTFB_REDESIGN_E2E !== '1' ||
    !process.env.E2E_API_URL ||
    !process.env.E2E_BASE_URL ||
    !process.env.E2E_ADMIN_USERNAME ||
    !process.env.E2E_ADMIN_PASSWORD,
  'Requires ACTFB_REDESIGN_E2E=1 and the real backend/admin environment',
)
test.use({ trace: 'off', video: 'off', actionTimeout: 20_000, navigationTimeout: 30_000 }) // Writes carry fixture flags and accepted answers.
const api = process.env.E2E_API_URL!
const base = process.env.E2E_BASE_URL!
const evidence = resolve(process.env.E2E_REDESIGN_EVIDENCE || '../artifacts/redesign-p1')
const widths = [1440, 1024, 390, 320] as const

async function call(request: APIRequestContext, path: string, token: string, data?: unknown) {
  const response = await request.fetch(`${api}${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data,
  })
  expect(response.ok(), `${path}: HTTP ${response.status()}`).toBe(true)
  return response.status() === 204 ? undefined : response.json()
}

async function signIn(page: Page, username: string, password: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/boards$/)
}

test('real catalog, profile, scoreboard, manual review and task authoring journeys', async (
  { page, request, browser },
  info,
) => {
  test.setTimeout(360_000)
  test.skip(info.project.name !== 'chromium', 'This journey explicitly exercises all four viewports')
  await mkdir(evidence, { recursive: true })

  const suffix = `${Date.now().toString(36)}${crypto.randomUUID().slice(0, 4)}`
  const username = `journey_${suffix}`
  const password = `Local-${crypto.randomUUID()}!`
  const flag = `flag{${crypto.randomUUID()}}`
  const answer = `flag{editor-${crypto.randomUUID()}}`
  const manualText = `The server must verify resource ownership before it returns the record for ${suffix}.`
  const taskTitle = `Journey authoring ${suffix}`
  const adminUsername = process.env.E2E_ADMIN_USERNAME!
  const adminPassword = process.env.E2E_ADMIN_PASSWORD!

  const admin = await call(request, '/auth/login', '', { username: adminUsername, password: adminPassword })
  await call(request, '/admin/users', admin.accessToken, {
    username,
    password,
    email: `${username}@actfb.test`,
    emailVerified: true,
    roles: ['user'],
  })
  const learner = await call(request, '/auth/login', '', { username, password })
  const board = await call(request, '/admin/boards', admin.accessToken, {
    slug: `journey-${suffix}`,
    name: `Journey board ${suffix}`,
    description: 'A real end-to-end journey fixture.',
    participationMode: 'INDIVIDUAL',
    registrationMode: 'OPEN',
    visibility: 'PUBLIC',
    rating: { visibility: 'PUBLIC' },
  })
  const flagModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Web exploitation',
    description: 'Real browser and HTTP boundaries.',
    type: 'TASKS',
    allowedTaskTypes: ['FLAG'],
    enabled: true,
    order: 0,
  })
  const manualModule = await call(request, `/admin/boards/${board.uuid}/modules`, admin.accessToken, {
    name: 'Written analysis',
    type: 'TASKS',
    allowedTaskTypes: ['MANUAL'],
    enabled: true,
    order: 1,
  })
  const flagTask = await call(request, `/admin/boards/${board.uuid}/modules/${flagModule.uuid}/tasks`, admin.accessToken, {
    title: `Journey flag ${suffix}`,
    category: 'Web',
    type: 'FLAG',
    description: 'Read the request and recover the flag.\n\n```http\nGET /training HTTP/1.1\n```',
    points: 50,
    visible: true,
    submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
    acceptedAnswers: [flag],
    instance: { enabled: false },
  })
  const manualTask = await call(request, `/admin/boards/${board.uuid}/modules/${manualModule.uuid}/tasks`, admin.accessToken, {
    title: `Explain the trust boundary ${suffix}`,
    category: 'Investigation',
    type: 'MANUAL',
    description: 'Explain which authorization boundary was crossed.',
    points: 100,
    visible: true,
    submission: { mode: 'TEXT', checker: 'MANUAL' },
    instance: { enabled: false },
  })
  await call(request, `/admin/boards/${board.uuid}/participants`, admin.accessToken, { userUuid: learner.user.uuid })
  await call(request, `/admin/boards/${board.uuid}/actions`, admin.accessToken, { action: 'PUBLISH' })

  async function openMarkdownSource(target: Page) {
    const source = target.getByLabel('Task description (Markdown source)')
    await expect(
      target.getByRole('textbox', { name: 'Task description', exact: true }).or(source),
    ).toBeVisible()
    const toggle = target.getByRole('button', { name: 'Source mode', exact: true })
    if (await toggle.count()) await toggle.click()
    await expect(source).toBeVisible()
    return source
  }

  const captures: object[] = []
  async function capture(target: Page, name: string, heading: string, content: Locator, role: string) {
    for (const width of widths) {
      await target.setViewportSize({ width, height: 900 })
      await expect(target.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible()
      await expect(content).toBeVisible()
      await expect(target.locator('[aria-label="Loading"]')).toHaveCount(0)
      await expect(target.getByText(/Could not load/)).toHaveCount(0)
      expect(
        await target.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `${name} at ${width}px overflows the document`,
      ).toBe(true)
      const path = `${evidence}/journey-${name}-${width}.png`
      await target.screenshot({ path })
      expect((await stat(path)).size, `${name} screenshot is not meaningful`).toBeGreaterThan(6_000)
      captures.push({
        name,
        route: new URL(target.url()).pathname,
        role,
        width,
        height: 900,
        theme: await target.evaluate(() => document.documentElement.dataset.theme ?? null),
      })
    }
  }

  const accountWrites: string[] = []
  page.on('request', (response) => {
    if (response.method() !== 'GET' && /\/api\/v2\/me$/.test(new URL(response.url()).pathname)) {
      accountWrites.push(response.method())
    }
  })

  await signIn(page, username, password)
  await expect(page.getByRole('heading', { level: 1, name: 'Boards', exact: true })).toBeVisible()
  const catalogCard = page.getByRole('link', { name: new RegExp(board.name) })
  await expect(catalogCard).toBeVisible()
  await catalogCard.click()
  await expect(page).toHaveURL(new RegExp(`/boards/${board.uuid}$`))
  await expect(page.getByRole('heading', { level: 1, name: board.name, exact: true })).toBeVisible()
  await expect(page.getByText('Joined', { exact: true })).toBeVisible()
  await capture(page, 'board', board.name, page.locator('[data-slot="board-modules"]'), 'participant')

  await page.goto('/profile')
  await expect(page.getByRole('heading', { level: 1, name: 'Profile', exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'industrial')
  await page.getByRole('radio', { name: /Graphite/ }).check()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'graphite')
  expect(await page.evaluate(() => localStorage.getItem('actfb.theme'))).toBe('graphite')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Profile', exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'graphite')
  await expect(page.getByRole('radio', { name: /Graphite/ })).toBeChecked()
  await capture(page, 'profile', 'Profile', page.locator('section[aria-labelledby="profile-appearance-heading"]'), 'participant')
  await page.getByRole('radio', { name: /Industrial/ }).check()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'industrial')
  expect(await page.evaluate(() => localStorage.getItem('actfb.theme'))).toBe('industrial')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Profile', exact: true })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'industrial')
  expect(accountWrites, 'a theme choice must not write the account').toEqual([])
  const browserStorage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))
  expect(browserStorage).not.toContain(flag)
  expect(browserStorage).not.toContain(password)
  expect(browserStorage).not.toContain(learner.accessToken)

  const solved = await request.fetch(
    `${api}/boards/${board.uuid}/modules/${flagModule.uuid}/tasks/${flagTask.uuid}/submissions`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${learner.accessToken}`, 'Idempotency-Key': crypto.randomUUID() },
      data: { text: flag },
    },
  )
  expect(solved.ok(), `flag submission: HTTP ${solved.status()}`).toBe(true)
  expect((await solved.json()).status).toBe('ACCEPTED')
  await page.goto(`/boards/${board.uuid}/scoreboard`)
  await expect(page.getByRole('heading', { level: 1, name: 'Scoreboard', exact: true })).toBeVisible()
  const ownRow = page.locator('tbody tr[data-own="true"]')
  await expect(ownRow).toBeVisible()
  await expect(ownRow.getByText('You', { exact: true })).toBeVisible()
  await expect(ownRow).toContainText('50')
  await page.getByLabel('Search participants by name').fill('No such participant')
  await expect(page.locator('[data-slot="own-place"]')).toContainText('Your place: 1 · 50 pts')
  await page.getByLabel('Search participants by name').fill('')
  await expect(ownRow).toBeVisible()
  const own = await call(request, `/boards/${board.uuid}/scoreboard/me`, learner.accessToken)
  expect(own.score).toBe(50)
  expect(own.place).toBe(1)
  await capture(page, 'scoreboard', 'Scoreboard', page.locator('[data-slot="scoreboard-scroll"]'), 'participant')

  await page.goto(`/boards/${board.uuid}/modules/${manualModule.uuid}/tasks/${manualTask.uuid}`)
  await expect(page.getByRole('heading', { level: 1, name: manualTask.title, exact: true })).toBeVisible()
  await page.getByLabel('Submission text').fill(manualText)
  await page.getByRole('button', { name: 'Submit for review', exact: true }).click()
  await expect(page.getByText('Awaiting review', { exact: true }).first()).toBeVisible()

  const adminContext = await browser.newContext({
    baseURL: base,
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  })
  const adminPage = await adminContext.newPage()
  try {
    const taskWrites: string[] = []
    adminPage.on('request', (request) => {
      if (
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) &&
        /\/api\/v2\/admin\/boards\/[^/]+\/modules\/[^/]+\/tasks(\/|$)/.test(new URL(request.url()).pathname)
      ) {
        taskWrites.push(request.method())
      }
    })
    await signIn(adminPage, adminUsername, adminPassword)
    await adminPage.goto(`/admin/boards/${board.uuid}?section=reviews`)
    await expect(adminPage.getByRole('heading', { level: 1, name: board.name, exact: true })).toBeVisible()
    await expect(adminPage.getByRole('heading', { level: 2, name: 'Submissions review', exact: true })).toBeVisible()
    const queueItem = adminPage.getByRole('button', { name: new RegExp(username) })
    await expect(queueItem).toBeVisible()
    await queueItem.click()
    await expect(adminPage.getByText(manualText, { exact: true })).toBeVisible()
    await expect(adminPage.getByRole('button', { name: 'Accept…', exact: true })).toBeVisible()
    await capture(adminPage, 'review', board.name, adminPage.getByText(manualText, { exact: true }), 'organizer')
    await adminPage.getByRole('button', { name: 'Accept…', exact: true }).click()
    const dialog = adminPage.getByRole('dialog').filter({ hasText: 'Accept this submission?' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Review message (optional)').fill('Evidence checked against the task requirements.')
    await dialog.getByRole('button', { name: 'Confirm accept', exact: true }).click()
    await expect(adminPage.getByText('Accepted by the server', { exact: true })).toBeVisible()
    await expect(adminPage.getByText(/100 points awarded/)).toBeVisible()
    await adminPage.setViewportSize({ width: 1440, height: 900 })
    await adminPage.screenshot({ path: `${evidence}/journey-review-accepted-1440.png` })
    captures.push({ name: 'review-accepted', route: new URL(adminPage.url()).pathname, role: 'organizer', width: 1440, height: 900 })

    const acceptedScore = await call(request, `/boards/${board.uuid}/me`, learner.accessToken)
    expect(acceptedScore.score).toBe(150)
    const acceptedOwn = await call(request, `/boards/${board.uuid}/scoreboard/me`, learner.accessToken)
    expect(acceptedOwn.score).toBe(150)
    expect(acceptedOwn.place).toBe(1)
    await page.goto(`/boards/${board.uuid}/scoreboard`)
    await expect(ownRow).toContainText('150')
    await page.getByLabel('Search participants by name').fill('No such participant')
    await expect(page.locator('[data-slot="own-place"]')).toContainText('Your place: 1 · 150 pts')
    await page.getByLabel('Search participants by name').fill('')
    await expect(ownRow).toContainText('150')

    await adminPage.goto(`/admin/boards/${board.uuid}?section=content&module=${manualModule.uuid}`)
    await expect(adminPage.getByRole('heading', { level: 1, name: board.name, exact: true })).toBeVisible()
    await expect(adminPage.getByRole('heading', { level: 2, name: 'Written analysis', exact: true })).toBeVisible()
    await adminPage.getByRole('button', { name: /Web exploitation/ }).click()
    await expect(adminPage.getByRole('heading', { level: 2, name: 'Web exploitation', exact: true })).toBeVisible()
    await expect(adminPage.getByRole('link', { name: 'New task', exact: true })).toBeVisible()
    await capture(adminPage, 'studio', board.name, adminPage.locator('[data-slot="studio-content"]'), 'organizer')

    await adminPage.getByRole('link', { name: 'New task', exact: true }).click()
    await expect(adminPage.getByRole('heading', { level: 1, name: 'New task', exact: true })).toBeVisible()
    await adminPage.getByLabel('Title').fill(taskTitle)
    await adminPage.getByLabel('Category').fill('Web')
    const source = await openMarkdownSource(adminPage)
    const markdown = `## Field notes\n\nVerify the ${suffix} boundary on the server.\n\n\`\`\`http\nGET /training HTTP/1.1\nHost: lab.example.test\n\`\`\``
    await source.fill(markdown)
    await adminPage.getByRole('tab', { name: 'Submission', exact: true }).click()
    const answers = adminPage.getByLabel('Accepted answers')
    await expect(answers).toHaveValue('')
    await answers.fill(answer)
    await adminPage.getByRole('button', { name: 'Save draft', exact: true }).click()
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Edit task', exact: true })).toBeVisible()
    const taskUuid = new URL(adminPage.url()).pathname.split('/').at(-2)!
    // The create flow saved from the Submission tab, and the same page component
    // keeps that tab across the route change; Content owns the title field.
    await adminPage.getByRole('tab', { name: 'Content', exact: true }).click()
    await expect(adminPage.getByLabel('Title')).toHaveValue(taskTitle)
    await adminPage.getByRole('tab', { name: 'Submission', exact: true }).click()
    await expect(adminPage.getByLabel('Accepted answers')).toHaveValue('')
    await adminPage.getByRole('tab', { name: 'Content', exact: true }).click()
    const reloadedSource = await openMarkdownSource(adminPage)
    await expect(reloadedSource).toHaveValue(markdown)
    await capture(adminPage, 'editor', 'Edit task', adminPage.getByLabel('Task description (Markdown source)'), 'organizer')

    await adminPage.getByLabel('Title').fill(`${taskTitle} revised`)
    await adminPage.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(adminPage.getByText('Changes saved', { exact: true })).toBeVisible()
    const taskPath = `/admin/boards/${board.uuid}/modules/${flagModule.uuid}/tasks/${taskUuid}`
    const saved = await call(request, taskPath, admin.accessToken)
    expect(saved.title).toBe(`${taskTitle} revised`)
    expect(saved.description).toContain('## Field notes')
    expect(saved.answerConfiguration.configured).toBe(true)
    expect(saved.answerConfiguration.acceptedAnswersCount).toBe(1)
    expect(JSON.stringify(saved)).not.toContain(answer)

    await adminPage.getByLabel('Title').fill('Discard this title')
    await adminPage.getByRole('link', { name: 'Cancel', exact: true }).click()
    const discard = adminPage.getByRole('dialog').filter({ hasText: 'Discard task changes?' })
    await expect(discard).toBeVisible()
    await discard.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(adminPage.getByLabel('Title')).toHaveValue('Discard this title')
    await expect(adminPage).toHaveURL(/\/edit$/)
    await adminPage.getByRole('link', { name: 'Cancel', exact: true }).click()
    await expect(discard).toBeVisible()
    await discard.getByRole('button', { name: 'Discard changes', exact: true }).click()
    await expect(adminPage).toHaveURL(new RegExp(`/admin/boards/${board.uuid}\\?section=content`))
    await expect(adminPage.getByRole('heading', { level: 1, name: board.name, exact: true })).toBeVisible()

    await adminPage.goto(`/admin/boards/${board.uuid}/modules/${flagModule.uuid}/tasks/${taskUuid}/edit`)
    await expect(adminPage.getByRole('heading', { level: 1, name: 'Edit task', exact: true })).toBeVisible()
    const writesBefore = taskWrites.length
    await adminPage.getByLabel('Title').fill('')
    await adminPage.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(adminPage.getByText('Title must be 1–128 characters.', { exact: true })).toBeVisible()
    expect(taskWrites.length, 'invalid input must not reach the API').toBe(writesBefore)
    await adminPage.getByLabel('Title').fill(`${taskTitle} final`)
    await adminPage.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect(adminPage.getByText('Changes saved', { exact: true })).toBeVisible()
    const kept = await call(request, taskPath, admin.accessToken)
    expect(kept.title).toBe(`${taskTitle} final`)
    expect(kept.answerConfiguration.acceptedAnswersCount).toBe(1)
    expect(JSON.stringify(kept)).not.toContain(answer)
  } finally {
    await adminContext.close()
  }

  await writeFile(
    `${evidence}/journey-captures.json`,
    JSON.stringify(
      {
        baseRevision: process.env.E2E_BASE_REVISION || 'working tree',
        captures,
        checks: [
          'real catalog lists the published board and opens it',
          'profile theme toggles Graphite/Industrial, persists across reload and stays browser-local',
          'canonical own scoreboard row after a real accepted flag submission',
          'manual submission through the participant UI reaches the review queue',
          'admin reads the submitted evidence before the verdict',
          'server-confirmed acceptance awards 100 points and the canonical score becomes 150',
          'Board Studio selects modules and the full-page editor creates, edits and reloads a real task',
          'Markdown description and write-only accepted answers stay server-authoritative while blank edits keep them',
          'dirty navigation is cancelled or discarded, then the task is re-opened and saved',
          'real invalid input blocks the save without an API write',
          'no document overflow at 1440/1024/390/320 on board, scoreboard, profile, studio, editor and review',
          'no credentials, fixture flags or write-only answers are stored in browser storage or evidence metadata',
        ],
      },
      null,
      2,
    ),
  )
})
