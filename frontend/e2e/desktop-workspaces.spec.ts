import { expect, test, type APIRequestContext, type BrowserContext, type Locator, type Page } from '@playwright/test'

/**
 * Authoring (Task 1) and workspace (Task 2) geometry, measured in a real
 * browser against the v3 surfaces.
 *
 *   ACTFB_E2E=1 \
 *   E2E_BASE_URL=http://127.0.0.1:5173 \
 *   E2E_API_URL=http://127.0.0.1:8080/api/v2 \
 *   E2E_ADMIN_USERNAME=... E2E_ADMIN_PASSWORD=... \
 *   E2E_PARTICIPANT_USERNAME=... E2E_PARTICIPANT_PASSWORD=... \
 *   [E2E_SCREENSHOT_DIR=/tmp/opencode/desktop-workspaces/task2] \
 *   bun run test:e2e -- desktop-workspaces.spec.ts
 *
 * Task 1 covers the authoring surfaces. Since the v3 quality pass these are
 * full pages (`/admin/boards/:uuid/settings`, `.../modules/new`,
 * `.../modules/:uuid/tasks/new`) sharing one `[data-slot="authoring-layout"]`
 * with a 320px settings rail, plus the site introduction form. The measured
 * geometry therefore comes from the page container, not from a 1200px dialog.
 *
 * Task 2 covers the shared page container, the reader/organizer boards, the
 * module workspace (modal-first task overlay plus the canonical standalone task
 * page) and the administration catalog. Fixtures are created through the real
 * HTTP API; no SQL and no token in browser storage.
 */
const enabled = process.env.ACTFB_E2E === '1'
const apiUrl = (process.env.E2E_API_URL || 'http://127.0.0.1:8080/api/v2').replace(/\/+$/, '')
const baseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173'
const adminUser = process.env.E2E_ADMIN_USERNAME ?? ''
const adminPass = process.env.E2E_ADMIN_PASSWORD ?? ''
const participantUser = process.env.E2E_PARTICIPANT_USERNAME ?? ''
const participantPass = process.env.E2E_PARTICIPANT_PASSWORD ?? ''
const screenshotDir = process.env.E2E_SCREENSHOT_DIR

interface Fixture {
  boardUuid: string
  boardName: string
  boardSlug: string
  flagModuleUuid: string
  manualModuleUuid: string
  instanceModuleUuid: string
  longModuleUuid: string
  firstTaskUuid: string
  joinCode: string
}

interface Box {
  x: number
  y: number
  width: number
  height: number
  top: number
  left: number
  right: number
  bottom: number
}

async function json<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  data?: unknown,
  token?: string,
): Promise<T> {
  const response = await request.fetch(`${apiUrl}${path}`, {
    method,
    data,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  })
  if (!response.ok()) {
    throw new Error(`${method} ${path} failed: ${response.status()} ${await response.text()}`)
  }
  if (response.status() === 204) return undefined as T
  return (await response.json()) as T
}

/**
 * The production login limiter is 10/minute per IP, and the root default-profile
 * suite that shares this owned backend has just signed several sessions in. Wait
 * out one window instead of weakening the limiter, then sign in again.
 */
async function signIn(page: Page, username: string, password: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto('/sign-in')
    await page.locator('#sign-in-username').fill(username)
    await page.locator('#sign-in-password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    const signedIn = await expect(page).toHaveURL(/\/boards/, { timeout: 8_000 })
      .then(() => true)
      .catch(() => false)
    if (signedIn) return
    if (attempt === 0) await page.waitForTimeout(61_000)
  }
  await expect(page).toHaveURL(/\/boards/)
}

/**
 * The auth endpoints are rate limited per IP (60 refreshes per minute) and every
 * hard navigation boots the SPA, which refreshes the access token once. A
 * full-file run can cross that budget, so a navigation that lands on the sign-in
 * page because of a RATE_LIMITED refresh waits out the window and retries
 * instead of reporting a geometry failure. A real session loss still surfaces on
 * the next assertion.
 */
async function navigate(page: Page, path: string): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.goto(path)
    // goto finishes before the SPA's asynchronous session guard. Wait for the
    // destination shell before deciding whether a rate-limit redirect occurred.
    await page.locator('main').waitFor({ state: 'visible' })
    if (!new URL(page.url()).pathname.startsWith('/sign-in')) return
    if (await page.getByText(/Too many attempts/).count() === 0) return
    await page.waitForTimeout(16_000)
  }
}

async function box(locator: Locator): Promise<Box> {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
    }
  })
}

async function screenshot(page: Page, name: string): Promise<void> {
  if (!screenshotDir) return
  await page.screenshot({ path: `${screenshotDir}/${name}.png` })
}

/** Screenshots start at the top with local fonts settled, so the page title is visible. */
async function capture(page: Page, name: string): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.evaluate(() => document.fonts.ready)
  await screenshot(page, name)
}

/**
 * Usable page width: the shared PageContainer is the last direct div in
 * `main`; its content box excludes the desktop side padding. This is the width
 * the CSS container queries see, not `window.innerWidth`. Administration pages
 * keep the persistent 232px shell sidebar, the participant shell has none.
 */
async function pageContentWidth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const main = document.querySelector('main')
    if (!main) throw new Error('main element missing')
    const containers = Array.from(main.children).filter(
      (child): child is HTMLElement => child instanceof HTMLElement && child.tagName === 'DIV',
    )
    const container = containers[containers.length - 1]
    const style = getComputedStyle(container)
    return container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  })
}

/** Count distinct card columns/rows from actual viewport coordinates. */
async function cardTracks(locator: Locator): Promise<{ columns: number; rows: number }> {
  const positions = await locator.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect()
      return { left: Math.round(rect.left), top: Math.round(rect.top) }
    }),
  )
  return {
    columns: new Set(positions.map((position) => position.left)).size,
    rows: new Set(positions.map((position) => position.top)).size,
  }
}

/** Track count of a grid from its computed `grid-template-columns`. */
async function gridTracks(locator: Locator): Promise<number> {
  return locator.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length)
}

/**
 * Real catalog fixtures through the documented authoring API. The catalog is
 * always available on the default profile (runtime instances are the separate
 * switch), so this needs no provider and no runtime credential.
 *
 * `ownTarget` is how many templates *this run* owns: the first call guarantees
 * three, the second six. The catalog itself is shared with the root
 * default-profile suite (which creates exactly one template on a fresh CI
 * database), so the list is always asserted against the real total and against
 * the run's own record count, never against a hard-coded catalog size.
 */
async function createCatalogTemplates(
  request: APIRequestContext,
  token: string,
  prefix: string,
  ownTarget: number,
): Promise<{ items: Array<{ uuid: string; name: string }>; created: number }> {
  const list = async () => {
    const page = await json<{ items: Array<{ uuid: string; name: string }> }>(
      request,
      'GET',
      '/admin/deployment-templates?limit=100&offset=0',
      undefined,
      token,
    )
    return page.items
  }

  const ownCount = (catalog: Array<{ name: string }>) =>
    catalog.filter((item) => item.name.startsWith(`${prefix} `)).length
  let items = await list()
  let created = 0
  while (ownCount(items) < ownTarget) {
    const index = ownCount(items) + 1
    const slug = `${prefix.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${index}`
    const manifestYaml = [
      'apiVersion: actfb.dev/v1alpha1',
      'kind: DeploymentTemplate',
      'metadata:',
      `  name: ${prefix} ${index}`,
      `  slug: ${slug}`,
      "  description: 'Browser-measured catalog fixture'",
      'nodes: []',
      '',
    ].join('\n')
    await json(request, 'POST', '/admin/deployment-templates', { manifestYaml, files: [] }, token)
    created += 1
    items = await list()
  }
  return { items, created }
}

/** `getBoundingClientRect` is visually scaled under CSS `zoom`; undo that for layout geometry. */
async function zoomedBox(locator: Locator, zoom: number): Promise<Box> {
  const rect = await box(locator)
  return {
    x: rect.x / zoom,
    y: rect.y / zoom,
    width: rect.width / zoom,
    height: rect.height / zoom,
    top: rect.top / zoom,
    left: rect.left / zoom,
    right: rect.right / zoom,
    bottom: rect.bottom / zoom,
  }
}

/** CSS zoom is a layout surrogate for browser zoom; `vw` units are not adjusted by it. */
async function setCssZoom(page: Page, zoom: number): Promise<void> {
  await page.evaluate((value) => {
    document.documentElement.style.zoom = value === 1 ? '' : String(value)
  }, zoom)
}

/**
 * The effective CSS viewport of a 200% browser zoom at 1920x1080: 960x540 CSS
 * pixels at devicePixelRatio 2. This uses Chromium's real device-metrics
 * emulation, not `setPageScaleFactor` (which only scales the visual viewport).
 */
async function emulateBrowserZoomLayout(page: Page): Promise<() => Promise<void>> {
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setDeviceMetricsOverride', {
    width: 960,
    height: 540,
    deviceScaleFactor: 2,
    mobile: false,
  })
  return async () => {
    await session.send('Emulation.clearDeviceMetricsOverride')
    await session.detach()
  }
}

/**
 * v3 authoring surfaces are full pages, not dialogs: the board, module and task
 * editors have their own routes. These helpers open the real page through the
 * shared authoring form and return that form as the measurement scope.
 */
async function openBoardEditor(page: Page, boardUuid: string): Promise<Locator> {
  await navigate(page, `/admin/boards/${boardUuid}/settings`)
  await expect(page.getByRole('heading', { name: 'Edit board' })).toBeVisible()
  const form = page.locator('form.authoring-body')
  await expect(form.locator('#board-description')).toBeVisible()
  await expect(form.locator('.ProseMirror')).toBeVisible()
  return form
}

async function openModuleEditor(page: Page, boardUuid: string): Promise<Locator> {
  await navigate(page, `/admin/boards/${boardUuid}/modules/new`)
  await expect(page.getByRole('heading', { name: 'Create module' })).toBeVisible()
  const form = page.locator('form.authoring-body')
  await expect(form.locator('#module-name')).toBeVisible()
  await expect(form.locator('.ProseMirror')).toBeVisible()
  return form
}

async function openTaskEditor(page: Page, boardUuid: string, moduleUuid: string): Promise<Locator> {
  await navigate(page, `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/new`)
  await expect(page.getByRole('heading', { name: 'New task' })).toBeVisible()
  await expect(page.locator('#task-title')).toBeVisible()
  await expect(page.locator('.ProseMirror')).toBeVisible()
  return page.locator('form').first()
}

/** Cancel is a link back to the Studio; unsaved work asks exactly once. */
async function leaveEditor(page: Page, scope: Locator): Promise<void> {
  await scope.getByRole('link', { name: 'Cancel' }).click()
  const discard = page.getByRole('button', { name: 'Discard changes' })
  if (await discard.isVisible().catch(() => false)) await discard.click()
  await expect(page).toHaveURL(/\/admin\/boards\/[0-9a-f-]{36}(\?.*)?$/)
}

async function moduleSection(page: Page, name: string): Promise<Locator> {
  return page.getByRole('heading', { name, exact: true }).locator('xpath=ancestor::section[1]')
}

/** Canonical code enrollment through the product UI, never a request mock. */
async function joinBoard(page: Page, joinCode: string): Promise<void> {
  // The v3 board page joins through the "Join this board" entry; the joined
  // state is confirmed by the persistent Joined badge (Leave lives in a menu).
  const join = page.getByRole('button', { name: 'Join this board' })
  if (!(await join.isVisible().catch(() => false))) return
  await join.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Board code').fill(joinCode)
  await dialog.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(page.getByText('Joined', { exact: true })).toBeVisible()
}

/**
 * A full-page editor scrolls the document: there is no inner authoring scroller
 * any more, so the form must not clip its own content and must not reintroduce
 * the dialog's `authoring-scroll` region.
 */
async function assertPageIsTheScroller(scope: Locator): Promise<void> {
  await expect(scope.locator('[data-slot="authoring-scroll"]')).toHaveCount(0)
  const metrics = await scope.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }))
  expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.clientHeight + 1)
}

/** Real column geometry of the shared authoring layout: main + 24px gap + rail. */
async function assertAuthoringColumns(scope: Locator, expectedRail: number): Promise<void> {
  const layout = scope.locator('[data-slot="authoring-layout"]')
  const main = scope.locator('[data-slot="authoring-main"]')
  const settings = scope.locator('[data-slot="authoring-settings"]')
  const layoutBox = await box(layout)
  const mainBox = await box(main)
  const settingsBox = await box(settings)

  expect(Math.abs(mainBox.top - settingsBox.top)).toBeLessThanOrEqual(1)
  expect(Math.abs(settingsBox.width - expectedRail)).toBeLessThanOrEqual(1)
  expect(Math.abs(settingsBox.left - mainBox.right - 24)).toBeLessThanOrEqual(1)
  expect(Math.abs(mainBox.width + 24 + settingsBox.width - layoutBox.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(settingsBox.right - layoutBox.right)).toBeLessThanOrEqual(1)
  expect(layoutBox.width).toBeGreaterThanOrEqual(1040)
}

async function assertAuthoringStacked(scope: Locator, expectedWidth?: number): Promise<void> {
  const layout = scope.locator('[data-slot="authoring-layout"]')
  const main = scope.locator('[data-slot="authoring-main"]')
  const settings = scope.locator('[data-slot="authoring-settings"]')
  const layoutBox = await box(layout)
  const mainBox = await box(main)
  const settingsBox = await box(settings)

  if (expectedWidth !== undefined) {
    expect(Math.abs(layoutBox.width - expectedWidth)).toBeLessThanOrEqual(1)
  }
  expect(Math.abs(mainBox.width - layoutBox.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(settingsBox.width - layoutBox.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(mainBox.left - settingsBox.left)).toBeLessThanOrEqual(1)
  expect(settingsBox.top).toBeGreaterThanOrEqual(mainBox.bottom - 1)
}

async function documentWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth)
}

test.describe('desktop authoring workspaces', () => {
  test.skip(!enabled, 'Set ACTFB_E2E=1 with a real backend to run browser geometry')
  test.describe.configure({ mode: 'serial' })

  let fixture: Fixture
  let adminContext: BrowserContext
  let adminPage: Page
  let participantContext: BrowserContext | undefined
  let participantPage: Page | undefined
  /** API token for fixture setup and byte-exact payload reads. */
  let adminToken: string
  /** Unique catalog prefix, so the measured catalog is this run's own data. */
  let catalogPrefix: string

  test.beforeAll(async ({ browser, request }) => {
    // This hook signs in two roles and then seeds the whole board. The login
    // limiter can cost one 61s wait plus an 8s failed-login detection per role,
    // so the worst case is ~140s of waiting before any fixture work. Playwright
    // applies `test.setTimeout` to the running hook only (verified: a 5s hook
    // passes under a 3s project timeout, and a 1s hook budget aborts it), so the
    // 90s project default stays in force for every individual test.
    test.setTimeout(240_000)
    if (!adminUser || !adminPass) throw new Error('E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD are required')

    // One owned browser session per role for the whole spec: the backend
    // limits logins per IP and the refresh token rotates on every use, so each
    // test must not sign in again.
    const contextOptions = {
      baseURL: baseUrl,
      viewport: test.info().project.use.viewport ?? undefined,
      deviceScaleFactor: test.info().project.use.deviceScaleFactor,
      isMobile: test.info().project.use.isMobile,
      hasTouch: test.info().project.use.hasTouch,
    }
    adminContext = await browser.newContext(contextOptions)
    adminPage = await adminContext.newPage()
    await signIn(adminPage, adminUser, adminPass)
    if (participantUser && participantPass) {
      participantContext = await browser.newContext(contextOptions)
      participantPage = await participantContext.newPage()
      await signIn(participantPage, participantUser, participantPass)
    }

    // The UI already signed in, so the fixture token comes from the existing
    // browser session through the app origin. That avoids a second password
    // login against the production limiter.
    const token = await adminPage.evaluate(async () => {
      const response = await fetch('/api/v2/auth/refresh', {
        method: 'POST',
        headers: { Origin: window.location.origin },
      })
      if (!response.ok) throw new Error(`token refresh failed: ${response.status}`)
      return ((await response.json()) as { accessToken: string }).accessToken
    })

    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`
    const boardName = `Desktop workspace ${suffix}`
    const boardSlug = `desktop-workspace-${suffix}`
    const board = await json<{ uuid: string }>(request, 'POST', '/admin/boards', {
      slug: boardSlug,
      name: boardName,
      description: 'Workspace fixture',
      participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN',
      visibility: 'PUBLIC',
      rating: { visibility: 'PUBLIC' },
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    }, token)

    const createModule = async (name: string, allowedTaskTypes: string[]) => {
      const module = await json<{ uuid: string }>(
        request,
        'POST',
        `/admin/boards/${board.uuid}/modules`,
        {
          name,
          description: '',
          type: 'TASKS',
          allowedTaskTypes,
          audienceUuids: [],
          enabled: true,
          order: 0,
          startsAt: null,
          endsAt: null,
          taskInstanceSettings: null,
        },
        token,
      )
      return module.uuid
    }

    const createFlagTask = async (moduleUuid: string, title: string, description: string) =>
      json<{ uuid: string }>(
        request,
        'POST',
        `/admin/boards/${board.uuid}/modules/${moduleUuid}/tasks`,
        {
          title,
          type: 'FLAG',
          category: 'misc',
          description,
          points: 50,
          visible: true,
          submission: {
            mode: 'TEXT',
            checker: 'AUTOMATIC',
            text: { required: true, minLength: 1, maxLength: 1024 },
            files: null,
          },
          acceptedAnswers: [`flag{workspace_${suffix}_${title.replace(/\W+/g, '_')}}`],
          instance: { enabled: false },
        },
        token,
      )

    const flagModuleUuid = await createModule('Workspace FLAG', ['FLAG'])
    const manualModuleUuid = await createModule('Workspace MANUAL', ['MANUAL'])
    const instanceModuleUuid = await createModule('Workspace INSTANCE', ['INSTANCE'])
    const longModuleUuid = await createModule('Workspace LONG', ['FLAG'])

    const firstTask = await createFlagTask(
      flagModuleUuid,
      'Workspace task 1',
      [
        'A readable paragraph for the desktop task reader.',
        '',
        '```',
        'x'.repeat(200),
        '```',
        '',
        '| field | description |',
        '|---|---|',
        '| one | two |',
      ].join('\n'),
    )
    for (const index of [2, 3, 4, 5, 6]) {
      await createFlagTask(flagModuleUuid, `Workspace task ${index}`, `Task ${index} description.`)
    }
    // A single unbroken token: the studio table wraps it inside its own column
    // instead of widening the page or clipping the title.
    await createFlagTask(longModuleUuid, `Long${'L'.repeat(120)}`, 'Long token fixture.')

    await json(request, 'POST', `/admin/boards/${board.uuid}/actions`, { action: 'PUBLISH' }, token)

    const joinCode = `WORKSPACE-${suffix}`
    await json(
      request,
      'POST',
      `/admin/boards/${board.uuid}/join-code`,
      { code: joinCode },
      token,
    )

    fixture = {
      boardUuid: board.uuid,
      boardName,
      boardSlug,
      flagModuleUuid,
      manualModuleUuid,
      instanceModuleUuid,
      longModuleUuid,
      firstTaskUuid: firstTask.uuid,
      joinCode,
    }
    adminToken = token
    catalogPrefix = `Workspace catalog ${suffix}`
  })

  test.afterAll(async () => {
    await adminContext?.close()
    await participantContext?.close()
  })

  test('board and module editors split into a 320px settings rail and keep the page as the only scroller at 1440', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1440, height: 900 })

    // v3: board settings is a page, so the authoring layout fills the page
    // container (1160 usable at 1440 with the 232px shell sidebar) instead of a
    // 1200px dialog.
    const boardForm = await openBoardEditor(page, fixture.boardUuid)
    expect(Math.abs((await pageContentWidth(page)) - 1160)).toBeLessThanOrEqual(1)
    const boardLayout = await box(boardForm.locator('[data-slot="authoring-layout"]'))
    expect(Math.abs(boardLayout.width - 1160)).toBeLessThanOrEqual(1)
    expect(Math.abs(boardLayout.left - 256)).toBeLessThanOrEqual(1)
    expect(Math.abs(boardLayout.right - 1416)).toBeLessThanOrEqual(1)
    await assertAuthoringColumns(boardForm, 320)
    expect(Math.abs((await box(boardForm.locator('[data-slot="authoring-main"]'))).width - 816))
      .toBeLessThanOrEqual(1)
    await assertPageIsTheScroller(boardForm)
    expect(await documentWidth(page)).toBe(1440)

    // The save action is a real page control, reachable at the end of the form.
    const save = boardForm.getByRole('button', { name: 'Save changes' })
    await save.scrollIntoViewIfNeeded()
    await expect(save).toBeInViewport()
    expect((await box(save)).height).toBeGreaterThanOrEqual(36)
    await screenshot(page, 'board-editor-1440')
    await leaveEditor(page, boardForm)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()

    const moduleForm = await openModuleEditor(page, fixture.boardUuid)
    const moduleLayout = await box(moduleForm.locator('[data-slot="authoring-layout"]'))
    expect(Math.abs(moduleLayout.width - 1160)).toBeLessThanOrEqual(1)
    await assertAuthoringColumns(moduleForm, 320)
    await assertPageIsTheScroller(moduleForm)
    await expect(moduleForm.locator('#module-name')).toBeVisible()
    await expect(moduleForm.locator('.ProseMirror')).toHaveCount(1)
    await screenshot(page, 'module-editor-1440')
    await leaveEditor(page, moduleForm)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
  })

  test('task editor page is 1552 wide at 1920 and keeps one editor, selection and undo across width changes', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1920, height: 1080 })

    const form = await openTaskEditor(page, fixture.boardUuid, fixture.flagModuleUuid)
    // v3 task authoring is tabbed on one page (Content/Submission/Files/Settings)
    // with the editor in the page column, not a 1360px dialog with a rail.
    const tabs = page.getByRole('tab')
    await expect(tabs).toHaveCount(4)
    expect(await tabs.allInnerTexts()).toEqual(['Content', 'Submission', 'Files', 'Settings'])
    expect(Math.abs((await pageContentWidth(page)) - 1552)).toBeLessThanOrEqual(1)
    expect(Math.abs((await box(form)).width - 1552)).toBeLessThanOrEqual(1)

    const editor = page.locator('.ProseMirror')
    await expect(editor).toHaveCount(1)
    expect(Math.abs((await box(editor)).width - 1550)).toBeLessThanOrEqual(2)
    await editor.evaluate((element) => {
      element.dataset.editorInstance = 'kept'
    })
    await editor.click()
    await page.keyboard.type('Undoable')
    await expect(editor).toContainText('Undoable')
    await page.keyboard.press('Control+z')
    await expect(editor).not.toContainText('Undoable')
    await page.keyboard.press('Control+Shift+z')
    await expect(editor).toContainText('Undoable')
    await screenshot(page, 'task-editor-1920')

    // Shrink to the 1024 admin column: the same DOM editor survives, now at the
    // 744px page width, and nothing overflows the document.
    await page.setViewportSize({ width: 1024, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(744)
    await expect(page.locator('.ProseMirror')).toHaveCount(1)
    expect(await page.locator('.ProseMirror').evaluate((element) =>
      (element as HTMLElement).dataset.editorInstance)).toBe('kept')
    expect(Math.abs((await box(page.locator('.ProseMirror'))).width - 742)).toBeLessThanOrEqual(2)
    expect(await documentWidth(page)).toBe(1024)
    await page.locator('.ProseMirror').click()
    await page.keyboard.type(' again')
    await expect(page.locator('.ProseMirror')).toContainText('again')
    await page.keyboard.press('Control+z')
    await expect(page.locator('.ProseMirror')).not.toContainText('again')
    await screenshot(page, 'task-editor-1024')

    // Grow back: still one editor instance and the wider page column.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(1160)
    await expect(page.locator('.ProseMirror')).toHaveCount(1)
    expect(await page.locator('.ProseMirror').evaluate((element) =>
      (element as HTMLElement).dataset.editorInstance)).toBe('kept')
    expect(Math.abs((await box(page.locator('.ProseMirror'))).width - 1158)).toBeLessThanOrEqual(2)
    await screenshot(page, 'task-editor-1440')
    await leaveEditor(page, form)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
  })

  test('MANUAL and INSTANCE task forms keep their fields on their own page tabs', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1920, height: 1080 })

    const manualForm = await openTaskEditor(page, fixture.boardUuid, fixture.manualModuleUuid)
    const contentWidth = await pageContentWidth(page)
    expect(contentWidth).toBe(1552)
    // Content owns the description editor; the submission policy and the
    // identity fields live on their own tabs, all in the same page column.
    await expect(page.locator('[data-slot="authoring-main"]')).toHaveCount(0)
    await expect(page.locator('#task-description')).toBeVisible()
    expect(Math.abs((await box(page.locator('#task-description'))).width - contentWidth)).toBeLessThanOrEqual(2)
    await page.getByRole('tab', { name: 'Submission' }).click()
    await expect(page.locator('#task-choice')).toBeVisible()
    await expect(page.locator('#task-text-min')).toBeVisible()
    expect(Math.abs((await box(page.locator('#task-choice'))).width - contentWidth)).toBeLessThanOrEqual(2)
    // Accepting files is a real policy choice: the file constraints then exist
    // on the Files tab instead of being hidden behind the TEXT default.
    await page.locator('#task-choice').selectOption('BOTH')
    await page.getByRole('tab', { name: 'Files' }).click()
    await expect(page.locator('#task-files-min')).toBeVisible()
    await page.getByRole('tab', { name: 'Settings' }).click()
    await expect(page.locator('#task-points')).toBeVisible()
    expect(Math.abs((await box(page.locator('#task-points'))).width - contentWidth)).toBeLessThanOrEqual(2)
    await screenshot(page, 'task-editor-manual-1920')
    await leaveEditor(page, manualForm)

    // Runtime instances are the separate switch: the default profile disables
    // `deployment.enabled`, so no approved version is bound and the Runtime tab
    // reports the honest empty state (never a fake success, never a disabled
    // feature claim). The authoring *catalog* stays available and is measured
    // with real templates in the catalog test.
    const instanceForm = await openTaskEditor(page, fixture.boardUuid, fixture.instanceModuleUuid)
    await expect(page.getByRole('tab')).toHaveCount(5)
    await expect(page.getByRole('tab', { name: 'Runtime' })).toBeVisible()
    await page.getByRole('tab', { name: 'Runtime' }).click()
    const runtimePanel = page.getByRole('tabpanel', { name: 'Runtime' })
    await expect(runtimePanel).toContainText('No approved template version is available for this module.')
    await expect(runtimePanel).not.toContainText('Template management is disabled')
    await expect(runtimePanel.getByRole('link', { name: 'Open deployment templates' })).toBeVisible()
    const binding = await page.request.get(
      `${apiUrl}/boards/${fixture.boardUuid}/modules/${fixture.instanceModuleUuid}/instance-templates`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    )
    // The API the page reads agrees with the empty state: no approved version
    // is bound to this fresh module.
    expect(binding.status()).toBe(200)
    expect(((await binding.json()) as { items: unknown[] }).items).toHaveLength(0)
    await expect(runtimePanel.getByText('Lifetime', { exact: true })).toBeVisible()
    await runtimePanel.getByRole('group', { name: 'Lifetime policy' }).getByRole('button', { name: 'Custom' }).click()
    await expect(page.locator('#task-lifetime-initial')).toBeVisible()
    // The lifetime override is a real number field beside its unit select, both
    // inside the page column.
    const lifetimeBox = await box(page.locator('#task-lifetime-initial'))
    expect(lifetimeBox.width).toBeGreaterThan(100)
    expect(lifetimeBox.width).toBeLessThanOrEqual(contentWidth)
    const unit = page.getByRole('combobox', { name: 'Lifetime unit' })
    await expect(unit).toBeVisible()
    expect((await box(unit)).left).toBeGreaterThanOrEqual(lifetimeBox.right)
    await screenshot(page, 'task-editor-instance-1920')
    await leaveEditor(page, instanceForm)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
  })

  test('site introduction form uses the 1100px main/settings split and stacks at 1024', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1440, height: 900 })
    await navigate(page, '/admin/site')
    await expect(page.locator('.ProseMirror')).toBeVisible()

    const form = page.locator('form.authoring-home')
    const layout = form.locator('[data-slot="authoring-layout"]')
    const main = form.locator('[data-slot="authoring-main"]')
    const settings = form.locator('[data-slot="authoring-settings"]')
    const layoutBox = await box(layout)
    const mainBox = await box(main)
    const settingsBox = await box(settings)
    // The shared page cap is 1600px outer / 1552px usable at 1920, and the
    // administration shell keeps its 232px sidebar, so 1440 has 1160px usable.
    expect(Math.abs(layoutBox.width - 1160)).toBeLessThanOrEqual(1)
    expect(Math.abs(mainBox.width - 816)).toBeLessThanOrEqual(1)
    expect(Math.abs(mainBox.top - settingsBox.top)).toBeLessThanOrEqual(1)
    expect(Math.abs(settingsBox.width - 320)).toBeLessThanOrEqual(1)
    expect(Math.abs(settingsBox.left - mainBox.right - 24)).toBeLessThanOrEqual(1)
    await expect(form.locator('#site-intro')).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Save changes' })).toBeVisible()
    await capture(page, 'site-introduction-1440')

    // The widened page container gives the site form the full 1552px usable
    // width at 1920; the 1100px container query still splits it.
    await page.setViewportSize({ width: 1920, height: 1080 })
    await expect.poll(async () => Math.round((await box(form)).width)).toBe(1552)
    expect(Math.abs((await box(form)).width - 1552)).toBeLessThanOrEqual(1)
    const wideMain = await box(main)
    const wideSettings = await box(settings)
    expect(Math.abs(wideMain.width - 1208)).toBeLessThanOrEqual(1)
    expect(Math.abs(wideSettings.width - 320)).toBeLessThanOrEqual(1)
    await capture(page, 'site-introduction-1920')

    // Below the 1100px usable-width threshold the form stacks in one column.
    await page.setViewportSize({ width: 1024, height: 900 })
    await expect.poll(async () => Math.round((await box(form)).width)).toBe(744)
    const stackedForm = await box(form)
    const stackedMain = await box(main)
    const stackedSettings = await box(settings)
    expect(stackedForm.width).toBeLessThan(1100)
    expect(Math.abs(stackedMain.width - stackedForm.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(stackedSettings.width - stackedForm.width)).toBeLessThanOrEqual(1)
    expect(stackedSettings.top).toBeGreaterThanOrEqual(stackedMain.bottom - 1)
  })

  test('phone authoring pages are exactly viewport wide, stack at 343px and keep 44px controls', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'phone', 'Phone geometry runs in the 375px phone project')
    await page.setViewportSize({ width: 375, height: 812 })

    // v3 authoring is a page, so the phone contract is "one full-width column
    // with 44px controls", not "a full-viewport dialog".
    const boardForm = await openBoardEditor(page, fixture.boardUuid)
    expect(await pageContentWidth(page)).toBe(343)
    await assertAuthoringStacked(boardForm, 343)
    expect((await box(boardForm.locator('#board-name'))).height).toBeGreaterThanOrEqual(44)
    const save = boardForm.getByRole('button', { name: 'Save changes' })
    await save.scrollIntoViewIfNeeded()
    await expect(save).toBeInViewport()
    expect((await box(save)).height).toBeGreaterThanOrEqual(44)
    expect(await documentWidth(page)).toBe(375)
    await screenshot(page, 'board-editor-375')
    await leaveEditor(page, boardForm)

    const moduleForm = await openModuleEditor(page, fixture.boardUuid)
    await assertAuthoringStacked(moduleForm, 343)
    expect((await box(moduleForm.locator('#module-name'))).height).toBeGreaterThanOrEqual(44)
    await screenshot(page, 'module-editor-375')
    await leaveEditor(page, moduleForm)

    const taskForm = await openTaskEditor(page, fixture.boardUuid, fixture.flagModuleUuid)
    expect(await pageContentWidth(page)).toBe(343)
    await expect(page.getByRole('tab')).toHaveCount(4)
    // Visual/Source stay functional on the phone, in one editor surface.
    await page.getByRole('button', { name: 'Source mode' }).click()
    const phoneSource = page.locator('#task-description')
    await expect(phoneSource).toBeVisible()
    expect(await phoneSource.evaluate((element) => getComputedStyle(element).overflowY)).toBe('auto')
    await page.getByRole('button', { name: 'Visual mode' }).click()
    await expect(page.locator('.ProseMirror')).toHaveCount(1)
    const cancel = taskForm.getByRole('link', { name: 'Cancel' })
    await cancel.scrollIntoViewIfNeeded()
    expect((await box(cancel)).height).toBeGreaterThanOrEqual(44)
    expect(await documentWidth(page)).toBe(375)
    await screenshot(page, 'task-editor-375')
    await leaveEditor(page, taskForm)

    // The modal-first task overlay is a full-viewport sheet on the phone: it
    // must sit exactly on the viewport origin, never half off-screen.
    const participant = participantPage!
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')
    await participant.setViewportSize({ width: 375, height: 812 })
    await navigate(participant, `/boards/${fixture.boardUuid}`)
    await expect(participant.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(participant, fixture.joinCode)
    await navigate(participant, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}?task=${fixture.firstTaskUuid}`)
    const sheet = participant.getByRole('dialog')
    await expect(sheet).toBeVisible()
    const sheetBox = await box(sheet)
    expect(Math.abs(sheetBox.width - 375)).toBeLessThanOrEqual(1)
    expect(Math.abs(sheetBox.height - 812)).toBeLessThanOrEqual(1)
    expect(Math.abs(sheetBox.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(sheetBox.top)).toBeLessThanOrEqual(1)
    await expect(sheet.locator('[data-slot="task-reader-body"]')).toHaveCount(1)
    expect(await documentWidth(participant)).toBe(375)
    await screenshot(participant, 'task-modal-375')
    await participant.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    // The desktop sidebar becomes a Sheet drawer; its entries stay 44px tall
    // and the page never widens past the phone viewport.
    await navigate(page, '/boards')
    await expect(page.getByRole('heading', { name: 'Boards', exact: true })).toBeVisible()
    expect(await documentWidth(page)).toBe(375)
    await page.getByRole('button', { name: 'Open navigation' }).click()
    const drawer = page.getByRole('dialog')
    const boardsLink = drawer.getByRole('link', { name: 'Boards', exact: true })
    await expect(boardsLink).toBeVisible()
    expect((await box(boardsLink)).height).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()

    await navigate(page, '/admin/site')
    await expect(page.locator('.ProseMirror')).toBeVisible()
    const form = page.locator('form.authoring-home')
    expect(Math.abs((await box(form)).width - 343)).toBeLessThanOrEqual(1)
    const main = await box(form.locator('[data-slot="authoring-main"]'))
    const settings = await box(form.locator('[data-slot="authoring-settings"]'))
    expect(settings.top).toBeGreaterThanOrEqual(main.bottom - 1)
    const siteSave = form.getByRole('button', { name: 'Save changes' })
    await siteSave.scrollIntoViewIfNeeded()
    expect((await box(siteSave)).height).toBeGreaterThanOrEqual(44)
    await screenshot(page, 'site-introduction-375')
  })

  test('page container uses the 1600px cap and keeps simple forms bounded', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, '/admin/boards')
    await expect(page.getByRole('heading', { name: 'Boards', exact: true })).toBeVisible()
    await expect.poll(() => pageContentWidth(page)).toBe(1552)

    // 1440 and 1024 keep the persistent 232px administration sidebar.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(1160)

    await page.setViewportSize({ width: 1024, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(744)

    // A simple account form stays on its previous bounded width; the wider
    // workspace never stretches every input to the page.
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, '/profile')
    await expect(page.getByRole('heading', { name: 'Profile', exact: true })).toBeVisible()
    await expect.poll(() => pageContentWidth(page)).toBe(1104)
    expect((await box(page.locator('#profile-username'))).width).toBeLessThanOrEqual(1104)
    // The participant shell has no sidebar, so the bounded form only narrows
    // once the viewport itself is narrower than its cap.
    await page.setViewportSize({ width: 1024, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(976)

    // Administrative tables use the wide page; their search control does not.
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, '/admin/users')
    await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible()
    expect((await box(page.getByPlaceholder('Search users'))).width).toBeLessThanOrEqual(384)
    const table = page.locator('[data-slot="table-container"]').first()
    await expect(table).toBeVisible()
    expect((await box(table)).width).toBeGreaterThan(1200)
    await capture(page, 'admin-users-1920')

    // Platform administration is the shell destination list; `/admin` resolves
    // to the board list, and every catalog page keeps the same content width.
    await navigate(page, '/admin')
    await expect(page).toHaveURL(/\/admin\/boards$/)
    await expect(page.getByRole('heading', { name: 'Boards', exact: true })).toBeVisible()
    const nav = page.getByRole('navigation', { name: 'Main navigation' })
    for (const destination of ['Boards', 'Users', 'Access groups', 'Integrations', 'Templates', 'Instances', 'Plugins', 'Site settings']) {
      await expect(nav.getByRole('link', { name: destination, exact: true })).toBeVisible()
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(1160)
    await capture(page, 'admin-boards-1440')
  })

  test('participant board renders the joined module grid in three columns at 1920/1440', async () => {
    const page = participantPage!
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()

    // Real canonical code enrollment through the UI, no request interception.
    await joinBoard(page, fixture.joinCode)
    // Membership-first v3 board: own standing is a compact meta line above the
    // one module grid (the former rail was removed by the redesign).
    await expect(page.locator('[data-slot="board-standing"]')).toContainText('Place')

    const grid = page.locator('[data-slot="board-modules"] .workspace-card-grid')
    const cards = grid.locator('> *')
    await expect(cards).toHaveCount(4)
    expect(await cardTracks(cards)).toEqual({ columns: 3, rows: 2 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1920)
    await capture(page, 'board-participant-1920')

    // 1440: the module container stays at or above 1120px, so the three
    // columns persist without horizontal overflow.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(cards).toHaveCount(4)
    expect(await cardTracks(cards)).toEqual({ columns: 3, rows: 2 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
    await capture(page, 'board-participant-1440')

    // Module tasks use the v3 dense tile grid: with the container at or above
    // 720px the tiles keep a 224px minimum and auto-fill the usable width, so
    // the track count follows the container math exactly and the document
    // never overflows.
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace FLAG' })).toBeVisible()
    const taskTiles = page.locator('[data-slot="module-tasks"] .module-task-grid__item')
    await expect(taskTiles).toHaveCount(6)
    const tileGrid = taskTiles.first().locator('xpath=..')
    const tracksAt = (width: number) => Math.floor((width + 8) / 232)
    const container1920 = await page.locator('[data-slot="module-tasks"]').evaluate((element) => element.clientWidth)
    const trackCount1920 = await gridTracks(tileGrid)
    expect(trackCount1920).toBe(tracksAt(container1920))
    expect((await box(taskTiles.first())).width).toBeGreaterThanOrEqual(224)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1920)
    await capture(page, 'module-participant-1920')

    await page.setViewportSize({ width: 1440, height: 900 })
    const container1440 = await page.locator('[data-slot="module-tasks"]').evaluate((element) => element.clientWidth)
    const trackCount1440 = await gridTracks(tileGrid)
    expect(trackCount1440).toBe(tracksAt(container1440))
    expect(trackCount1440).toBeLessThan(trackCount1920)
    expect((await box(taskTiles.first())).width).toBeGreaterThanOrEqual(224)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
    await capture(page, 'module-participant-1440')
  })

  test('task overlay is a 680-800px modal over the intact module grid at 1920/1440', async () => {
    const page = participantPage!
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(page, fixture.joinCode)

    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace FLAG' })).toBeVisible()
    const tiles = page.locator('[data-slot="module-tasks"] .module-task-grid__item')
    await expect(tiles).toHaveCount(6)
    const gridBefore = await tiles.evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().left)))
    const tracksBefore = await cardTracks(tiles)

    // Opening a task is an overlay on the module workspace, not a route away.
    await tiles.first().getByRole('link').first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const dialogBox = await box(dialog)
    // The owner contract for desktop short tasks is 680-800px wide.
    expect(dialogBox.width).toBeGreaterThanOrEqual(680)
    expect(dialogBox.width).toBeLessThanOrEqual(800)
    expect(Math.abs(dialogBox.width - 760)).toBeLessThanOrEqual(1)
    expect(Math.abs(dialogBox.left - (1920 - dialogBox.width) / 2)).toBeLessThanOrEqual(1)
    expect(dialogBox.left).toBeGreaterThanOrEqual(24)
    expect(1920 - dialogBox.right).toBeGreaterThanOrEqual(24)
    expect(dialogBox.height).toBeLessThanOrEqual(900)
    expect(new URL(page.url()).searchParams.get('task')).toBe(fixture.firstTaskUuid)

    // Exactly one inner scroller; the dialog header stays outside it.
    const scrollers = dialog.locator('[data-slot="task-reader-body"]')
    await expect(scrollers).toHaveCount(1)
    expect(await scrollers.first().evaluate((element) => getComputedStyle(element).overflowY)).toBe('auto')
    expect(await dialog.locator('[data-slot="task-dialog-header"]').evaluate((element) =>
      element.closest('[data-slot="task-reader-body"]') === null)).toBe(true)

    // The canonical standalone link is a real anchor to the task route.
    const newTab = dialog.getByRole('link', { name: /new tab/i })
    await expect(newTab).toHaveCount(1)
    expect(await newTab.getAttribute('target')).toBe('_blank')
    expect(await newTab.getAttribute('rel')).toContain('noopener')
    expect(await newTab.getAttribute('href'))
      .toBe(`/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}/tasks/${fixture.firstTaskUuid}`)

    // The grid underneath keeps its DOM, its column count and its scroll state.
    expect(await tiles.evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().left)))).toEqual(gridBefore)
    expect(await cardTracks(tiles)).toEqual(tracksBefore)
    expect(await documentWidth(page)).toBe(1920)
    await screenshot(page, 'task-modal-1920')

    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await box(dialog)).width)).toBe(760)
    expect(await cardTracks(tiles)).toEqual(tracksBefore)
    expect(await documentWidth(page)).toBe(1440)
    await screenshot(page, 'task-modal-1440')

    // Escape closes the overlay, restores the module URL and leaves the grid in
    // place (no grid remount, no lost columns).
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(new URL(page.url()).searchParams.get('task')).toBeNull()
    await expect(page.getByRole('heading', { name: 'Workspace FLAG' })).toBeVisible()
    expect(await cardTracks(tiles)).toEqual(tracksBefore)
  })

  test('participant task stacks at 1024 and splits at 1920/1440 with an 80ch prose measure', async () => {
    const page = participantPage!
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')
    await page.setViewportSize({ width: 1920, height: 1080 })
    // Join through the real canonical code flow if the previous participant
    // test has not already enrolled this fixture account.
    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(page, fixture.joinCode)
    let historyRequests = 0
    page.on('request', (request) => {
      if (request.url().includes('/submissions/me')) historyRequests += 1
    })

    await navigate(page, 
      `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}/tasks/${fixture.firstTaskUuid}`,
    )
    await expect(page.getByRole('heading', { name: 'Workspace task 1' })).toBeVisible()

    const workspace = page.locator('[data-slot="workspace"]')
    const main = workspace.locator('[data-slot="workspace-main"]')
    const aside = workspace.locator('[data-slot="workspace-aside"]')
    const mainBox = await box(main)
    const asideBox = await box(aside)
    expect(Math.abs(mainBox.width - 1168)).toBeLessThanOrEqual(1)
    expect(Math.abs(asideBox.width - 360)).toBeLessThanOrEqual(1)
    expect(Math.abs(asideBox.left - mainBox.right - 24)).toBeLessThanOrEqual(1)
    expect(Math.abs(mainBox.top - asideBox.top)).toBeLessThanOrEqual(1)
    await expect(aside.getByRole('textbox', { name: 'Flag', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your submissions' })).toBeVisible()
    expect(historyRequests).toBe(1)

    // Prose text blocks keep the 80ch measure (16px reader: ~768px); code uses
    // the panel and scrolls inside itself instead of widening the document.
    const description = page.locator('section[aria-label="Task description"]')
    const paragraphBox = await box(description.locator('.markdown-body p').first())
    expect(paragraphBox.width).toBeGreaterThan(700)
    expect(paragraphBox.width).toBeLessThanOrEqual(780)
    const pre = description.locator('.markdown-body pre').first()
    const preBox = await box(pre)
    expect(preBox.width).toBeGreaterThan(paragraphBox.width)
    const preOverflow = await pre.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(preOverflow.scrollWidth).toBeGreaterThan(preOverflow.clientWidth)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1920)
    await capture(page, 'task-participant-1920')

    // 1440: full-width participant shell (no persistent sidebar) -> 1392
    // inner -> 1008 main + 360 rail + 24 gap.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await box(main)).width)).toBe(1008)
    expect(Math.abs((await box(aside)).width - 360)).toBeLessThanOrEqual(1)
    await capture(page, 'task-participant-1440')

    // 1024: the 976px inner container is below the 1100px workspace
    // breakpoint -> full-width stack.
    await page.setViewportSize({ width: 1024, height: 900 })
    const stackedMain = await box(main)
    const stackedAside = await box(aside)
    expect(Math.abs(stackedMain.width - 976)).toBeLessThanOrEqual(1)
    expect(Math.abs(stackedAside.width - 976)).toBeLessThanOrEqual(1)
    expect(stackedAside.top).toBeGreaterThanOrEqual(stackedMain.bottom - 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1024)
    // Resizing neither refetches own history nor mounts a second form.
    expect(historyRequests).toBe(1)
    await expect(page.getByRole('textbox', { name: 'Flag', exact: true })).toHaveCount(1)
    await capture(page, 'task-participant-1024')
  })

  test('organizer preview keeps the explanation without participant controls or own-history requests', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1920, height: 1080 })
    const ownHistory: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/submissions/me')) ownHistory.push(request.url())
    })

    await navigate(page, 
      `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}/tasks/${fixture.firstTaskUuid}`,
    )
    await expect(page.getByText('Organizer preview')).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Flag', exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Your submissions' })).toHaveCount(0)
    const aside = page.locator('[data-slot="workspace-aside"]')
    await expect(aside).toContainText('Submission and instance actions are available after joining the board.')
    expect(ownHistory).toHaveLength(0)
    await capture(page, 'task-preview-1920')
  })

  test('admin board studio keeps a 220px module rail beside the dense task table at 1920/1440/1024', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, `/admin/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()

    // v3 Board Studio: a module master-detail instead of a workspace split with
    // a Join code / Lifecycle rail. The rail is 220px and the task table owns
    // the rest of the page column.
    const studio = page.locator('[data-slot="studio-content"]')
    await expect(studio).toBeVisible()
    const rail = page.locator('.studio-modules')
    await expect(rail).toBeVisible()
    await expect(page.locator('.studio-module-select')).toBeHidden()
    await page.locator('.studio-module-option', { hasText: 'Workspace FLAG' }).click()
    const section = await moduleSection(page, 'Workspace FLAG')
    await expect(section).toBeVisible()

    const railBox = await box(rail)
    const contentWidth = await pageContentWidth(page)
    expect(contentWidth).toBe(1552)
    expect(Math.abs(railBox.width - 220)).toBeLessThanOrEqual(1)
    expect(Math.abs(railBox.left - 300)).toBeLessThanOrEqual(1)
    expect(Math.abs((await box(studio)).width - contentWidth)).toBeLessThanOrEqual(1)
    const tableBox = await box(section.locator('[data-slot="table-container"]').first())
    expect(Math.abs(tableBox.left - railBox.right - 16)).toBeLessThanOrEqual(2)
    expect(Math.abs(tableBox.right - (300 + contentWidth))).toBeLessThanOrEqual(2)

    // Dense rows: the 44-52px target with the category in its own column.
    const rows = section.locator('[data-slot="studio-task-table"] tbody tr')
    await expect(rows).toHaveCount(6)
    const rowHeights = await rows.evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().height)))
    for (const height of rowHeights) {
      expect(height).toBeGreaterThanOrEqual(44)
      expect(height).toBeLessThanOrEqual(52)
    }
    await expect(rows.first().locator('td').nth(1)).toBeVisible()
    await capture(page, 'admin-board-studio-1920')

    // 1440: 1160 usable -> 220 rail + 16 gap + 924 table column, and the
    // ordinary module table fits without local horizontal scrolling.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(async () => Math.round((await box(rail)).width)).toBe(220)
    const wideTable = section.locator('[data-slot="table-container"]').first()
    const wideMetrics = await wideTable.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(wideMetrics.scrollWidth).toBeLessThanOrEqual(wideMetrics.clientWidth + 1)
    expect(Math.abs((await box(wideTable)).width - 922)).toBeLessThanOrEqual(2)
    expect(await documentWidth(page)).toBe(1440)
    await capture(page, 'admin-board-studio-1440')

    // 1024: the rail stays (the studio keeps the master-detail at its narrowest
    // desktop width) and the row folds category/points/state into one meta line.
    await page.setViewportSize({ width: 1024, height: 900 })
    await expect(page.locator('.studio-modules')).toBeVisible()
    await expect(page.locator('.studio-module-select')).toBeHidden()
    expect(await pageContentWidth(page)).toBe(744)
    const narrowHeights = await rows.evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().height)))
    for (const height of narrowHeights) {
      expect(height).toBeGreaterThanOrEqual(44)
      expect(height).toBeLessThanOrEqual(72)
    }
    await expect(rows.first().locator('td').nth(1)).toBeHidden()
    await expect(rows.first().locator('td').first()).toContainText('misc · 50 points · Published')
    expect(await documentWidth(page)).toBe(1024)

    // Sections are query state, not a second navigation: Registration owns the
    // join code, Settings owns the lifecycle disclosure.
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, `/admin/boards/${fixture.boardUuid}?section=access`)
    await expect(page.getByRole('heading', { name: 'Registration' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Join code' })).toBeVisible()

    await navigate(page, `/admin/boards/${fixture.boardUuid}?section=settings`)
    await expect(page.getByRole('heading', { name: 'Board details' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Lifecycle' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Edit board' })).toBeVisible()
    const toggle = page.getByRole('button', { name: 'Show lifecycle actions' })
    expect(await toggle.getAttribute('aria-expanded')).toBe('false')
    await expect(page.getByRole('button', { name: 'Delete board' })).toHaveCount(0)
    await capture(page, 'admin-board-settings-1920')

    await toggle.click()
    await expect(page.getByRole('button', { name: 'Delete board' })).toBeVisible()
    await capture(page, 'admin-board-settings-1920-lifecycle-open')
    await page.getByRole('button', { name: 'Delete board' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Delete board' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  })

  test('admin studio wraps a long task title inside its own column at 1024', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1024, height: 900 })
    await navigate(page, `/admin/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()

    const rail = page.locator('.studio-modules')
    await page.locator('.studio-module-option', { hasText: 'Workspace LONG' }).click()
    const section = await moduleSection(page, 'Workspace LONG')
    await expect(section).toBeVisible()
    const railBox = await box(rail)
    expect(Math.abs(railBox.width - 220)).toBeLessThanOrEqual(1)

    // v3 wraps long titles instead of horizontally scrolling the table: the row
    // grows, the title link is never clipped and the document keeps its width.
    const scroller = section.locator('[data-slot="table-container"]').first()
    const metrics = await scroller.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
    }))
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
    expect(await documentWidth(page)).toBe(1024)

    const row = section.locator('[data-slot="studio-task-table"] tbody tr').first()
    const rowBox = await box(row)
    expect(rowBox.height).toBeGreaterThan(88)
    const titleLink = row.locator('a').first()
    const titleMetrics = await titleLink.evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      text: element.textContent ?? '',
    }))
    expect(titleMetrics.text.length).toBeGreaterThan(120)
    expect(titleMetrics.scrollWidth).toBeLessThanOrEqual(titleMetrics.clientWidth + 1)
    await capture(page, 'admin-board-long-token-1024')
  })

  test('legacy invite action wraps inside 375px without widening the document', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'phone', 'Phone geometry runs in the 375px phone project')
    await navigate(page, `/admin/boards/${fixture.boardUuid}?section=access`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()

    const legacy = page.getByRole('button', { name: /Legacy invite code/ })
    await expect(legacy).toBeVisible()
    const legacyBox = await box(legacy)
    expect(legacyBox.width).toBeLessThanOrEqual(343)
    expect(legacyBox.height).toBeGreaterThanOrEqual(44)
    await expect(legacy).toHaveCSS('white-space', 'normal')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await capture(page, 'admin-board-375')
  })

  test('deployment template catalog renders every real record as a dense list row', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1920, height: 1080 })

    // The authoring catalog is a separate switch from runtime instances and is
    // always served, so real templates are created through the documented API
    // and measured here. No provider, no runtime credential, no interception.
    const ownCount = (items: Array<{ name: string }>) =>
      items.filter((item) => item.name.startsWith(`${catalogPrefix} `)).length
    const three = await createCatalogTemplates(page.request, adminToken, catalogPrefix, 3)
    // Three real templates of this run's own, plus whatever the shared
    // default-profile suite already created, are in the catalog.
    expect(ownCount(three.items)).toBe(3)
    expect(three.items.length).toBeGreaterThanOrEqual(3)
    await navigate(page, '/admin/templates')
    await expect(page.getByRole('heading', { name: 'Deployment templates' })).toBeVisible()
    await expect(page.getByText('Template management is disabled')).toHaveCount(0)
    await expect(page.getByText('Could not load deployment templates')).toHaveCount(0)

    // The v3 catalog is a dense list, not a card grid: one row per record, each
    // row a real navigable link to its own template route.
    const rows = page.locator('main a[href^="/admin/templates/"]')
    await expect(rows).toHaveCount(three.items.length)
    expect(await rows.first().getAttribute('href')).toMatch(/^\/admin\/templates\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('link', { name: new RegExp(catalogPrefix) })).toHaveCount(3)
    expect(Math.abs((await box(rows.first())).width - 1552)).toBeLessThanOrEqual(2)
    expect(await documentWidth(page)).toBe(1920)
    await capture(page, 'admin-templates-1920-3')

    // 1440 -> 1160 usable, still the wide page with no document overflow.
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(1160)
    expect(Math.abs((await box(rows.first())).width - 1160)).toBeLessThanOrEqual(2)
    expect(await documentWidth(page)).toBe(1440)
    await capture(page, 'admin-templates-1440-3')

    // 1024 -> 744 usable: the row keeps its three catalog columns (the `lg`
    // breakpoint) and still fits the page without horizontal scrolling.
    await page.setViewportSize({ width: 1024, height: 768 })
    await expect.poll(() => pageContentWidth(page)).toBe(744)
    expect(await gridTracks(rows.first())).toBe(3)
    expect(Math.abs((await box(rows.first())).width - 744)).toBeLessThanOrEqual(2)
    expect(await documentWidth(page)).toBe(1024)

    // 1023 -> 743 usable: below the breakpoint the same record stacks into one
    // column instead of squeezing three tracks.
    await page.setViewportSize({ width: 1023, height: 768 })
    await expect.poll(() => pageContentWidth(page)).toBe(743)
    expect(await gridTracks(rows.first())).toBe(1)
    expect(Math.abs((await box(rows.first())).width - 743)).toBeLessThanOrEqual(2)
    expect(await documentWidth(page)).toBe(1023)

    // Three more templates through the same API, then the product's own search
    // submit (the list's refresh control): six of this run's records.
    const six = await createCatalogTemplates(page.request, adminToken, catalogPrefix, 6)
    expect(ownCount(six.items)).toBe(6)
    expect(six.items.length).toBeGreaterThanOrEqual(6)
    expect(six.created).toBe(3)
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(rows).toHaveCount(six.items.length)
    await expect(page.getByRole('link', { name: new RegExp(catalogPrefix) })).toHaveCount(6)
    expect(await gridTracks(rows.first())).toBe(3)
    const listed = await json<{ items: Array<{ name: string }> }>(
      page.request,
      'GET',
      '/admin/deployment-templates?limit=100&offset=0',
      undefined,
      adminToken,
    )
    expect(listed.items).toHaveLength(six.items.length)
    expect(await rows.count()).toBe(listed.items.length)
    await capture(page, 'admin-templates-1920-6')
  })

  test('workspace and grid thresholds switch on the measured container width', async () => {
    const page = participantPage!
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')

    // The participant account must be enrolled before any task read; joining is
    // idempotent, so this keeps the test runnable in isolation.
    await page.setViewportSize({ width: 1148, height: 900 })
    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(page, fixture.joinCode)

    // The task workspace switches at 1100px of usable width. The participant
    // shell has no sidebar, so 1148px viewport gives exactly 1100px usable
    // (split, 716px task main) and 1147px gives 1099px (stacked).
    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}/tasks/${fixture.firstTaskUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace task 1' })).toBeVisible()
    await expect.poll(() => pageContentWidth(page)).toBe(1100)
    const taskMain = page.locator('[data-slot="workspace-main"]')
    const taskAside = page.locator('[data-slot="workspace-aside"]')
    expect(Math.abs((await box(taskMain)).width - 716)).toBeLessThanOrEqual(1)
    expect(Math.abs((await box(taskAside)).width - 360)).toBeLessThanOrEqual(1)
    expect(Math.abs((await box(taskAside)).left - (await box(taskMain)).right - 24)).toBeLessThanOrEqual(1)
    await capture(page, 'task-participant-1148-threshold')

    await page.setViewportSize({ width: 1147, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(1099)
    expect(Math.abs((await box(taskMain)).width - 1099)).toBeLessThanOrEqual(1)
    expect(Math.abs((await box(taskAside)).width - 1099)).toBeLessThanOrEqual(1)
    expect((await box(taskAside)).top).toBeGreaterThanOrEqual((await box(taskMain)).bottom - 1)

    // Board modules count their own container: three columns from 1120px, two
    // from 640px, one below. 1168px viewport -> 1120 usable; 1167 -> 1119.
    await page.setViewportSize({ width: 1168, height: 900 })
    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(page, fixture.joinCode)
    await expect.poll(() => pageContentWidth(page)).toBe(1120)
    const boardCards = page.locator('[data-slot="board-modules"] .workspace-card-grid > *')
    await expect(boardCards).toHaveCount(4)
    expect(await cardTracks(boardCards)).toEqual({ columns: 3, rows: 2 })

    await page.setViewportSize({ width: 1167, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(1119)
    expect(await cardTracks(boardCards)).toEqual({ columns: 2, rows: 2 })

    await page.setViewportSize({ width: 688, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(640)
    expect(await cardTracks(boardCards)).toEqual({ columns: 2, rows: 2 })

    await page.setViewportSize({ width: 687, height: 900 })
    await expect.poll(() => pageContentWidth(page)).toBe(639)
    expect(await cardTracks(boardCards)).toEqual({ columns: 1, rows: 4 })

    // Module tiles switch their minimum at 720px of container width: 224px
    // above it, 148px below, so the auto-fill track count is derived from the
    // container and the current minimum, never from the viewport.
    const tilesAt = (width: number) =>
      width >= 720 ? Math.floor((width + 8) / 232) : Math.floor((width + 8) / 156)
    await page.setViewportSize({ width: 768, height: 900 })
    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace FLAG' })).toBeVisible()
    const taskTiles = page.locator('[data-slot="module-tasks"] .module-task-grid__item')
    await expect(taskTiles).toHaveCount(6)
    const tileGrid = taskTiles.first().locator('xpath=..')
    const container768 = await page.locator('[data-slot="module-tasks"]').evaluate((element) => element.clientWidth)
    expect(container768).toBe(720)
    expect(await gridTracks(tileGrid)).toBe(tilesAt(720))
    expect((await box(taskTiles.first())).width).toBeGreaterThanOrEqual(224)

    await page.setViewportSize({ width: 767, height: 900 })
    const container767 = await page.locator('[data-slot="module-tasks"]').evaluate((element) => element.clientWidth)
    expect(container767).toBe(719)
    expect(await gridTracks(tileGrid)).toBe(tilesAt(719))
    expect((await box(taskTiles.first())).width).toBeGreaterThanOrEqual(148)
    expect(await documentWidth(page)).toBe(767)

    // The Studio master-detail switches at the 1024px media breakpoint: the
    // module rail above it, the compact select below it.
    const admin = adminPage
    await admin.setViewportSize({ width: 1024, height: 900 })
    await navigate(admin, `/admin/boards/${fixture.boardUuid}`)
    await expect(admin.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await expect(admin.locator('.studio-modules')).toBeVisible()
    await expect(admin.locator('.studio-module-select')).toBeHidden()
    expect(await pageContentWidth(admin)).toBe(744)

    await admin.setViewportSize({ width: 1023, height: 900 })
    await expect(admin.locator('.studio-module-select')).toBeVisible()
    await expect(admin.locator('.studio-modules')).toBeHidden()
    expect(await pageContentWidth(admin)).toBe(743)
    expect(await gridTracks(admin.locator('[data-slot="studio-content"]'))).toBe(1)
    expect(await documentWidth(admin)).toBe(1023)
  })

  test('200% CSS zoom reflows columns instead of shrinking controls', async () => {
    const page = participantPage!
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')

    // CSS `zoom` is an honest layout surrogate: the layout viewport becomes
    // 1920 / 2 = 960 CSS px. The participant shell has no sidebar, so the page
    // padding leaves 912px usable. It is not OS zoom, and `vw` units are
    // deliberately not adjusted by it; the dialog/`vw` behaviour of a real 200%
    // zoom is covered by the device-metrics test below.
    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(page, fixture.joinCode)
    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}/tasks/${fixture.firstTaskUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace task 1' })).toBeVisible()
    await setCssZoom(page, 2)
    await expect.poll(() => pageContentWidth(page)).toBe(912)

    const taskMain = page.locator('[data-slot="workspace-main"]')
    const taskAside = page.locator('[data-slot="workspace-aside"]')
    const zoomMain = await zoomedBox(taskMain, 2)
    const zoomAside = await zoomedBox(taskAside, 2)
    expect(Math.abs(zoomMain.width - 912)).toBeLessThanOrEqual(1)
    expect(Math.abs(zoomAside.width - 912)).toBeLessThanOrEqual(1)
    expect(zoomAside.top).toBeGreaterThanOrEqual(zoomMain.bottom - 1)

    // The submission control keeps its size and stays focusable; nothing is
    // squeezed to fit a column that no longer exists.
    const flag = page.getByRole('textbox', { name: 'Flag', exact: true })
    await expect(flag).toHaveCount(1)
    expect((await zoomedBox(flag, 2)).width).toBeLessThanOrEqual(912)
    expect((await zoomedBox(flag, 2)).height).toBeGreaterThanOrEqual(32)
    await flag.focus()
    expect(await flag.evaluate((element) => document.activeElement === element)).toBe(true)

    // No page-level horizontal scrolling: document scroll width is scaled by
    // the same zoom factor.
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth * 2 + 1)
    await capture(page, 'task-participant-200zoom')

    // Module tiles at an effective 912px: the auto-fill math still holds, so
    // three 224px tracks instead of squeezed columns. The module workspace root
    // is a full-bleed wrapper, so the tile container is measured directly.
    await setCssZoom(page, 1)
    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace FLAG' })).toBeVisible()
    await setCssZoom(page, 2)
    const moduleContainer = page.locator('[data-slot="module-tasks"]')
    await expect.poll(() => moduleContainer.evaluate((element) => element.clientWidth)).toBe(912)
    const taskTiles = page.locator('[data-slot="module-tasks"] .module-task-grid__item')
    await expect(taskTiles).toHaveCount(6)
    const tileGrid = taskTiles.first().locator('xpath=..')
    expect(await gridTracks(tileGrid)).toBe(Math.floor((912 + 8) / 232))
    expect((await zoomedBox(taskTiles.first(), 2)).width).toBeGreaterThanOrEqual(224)
    await capture(page, 'module-participant-200zoom')

    // The site form stacks at the same effective width and its save action
    // stays reachable, not clipped. This is the organizer surface, so it uses
    // the admin session (680px usable at an effective 960px viewport) rather
    // than the participant one.
    await setCssZoom(page, 1)
    const admin = adminPage
    await admin.setViewportSize({ width: 1920, height: 1080 })
    await navigate(admin, '/admin/site')
    await expect(admin.locator('.ProseMirror')).toBeVisible()
    await setCssZoom(admin, 2)
    await expect.poll(() => pageContentWidth(admin)).toBe(680)
    const siteForm = admin.locator('form.authoring-home')
    expect((await zoomedBox(siteForm, 2)).width).toBeLessThanOrEqual(680)
    const save = siteForm.getByRole('button', { name: 'Save changes' })
    await save.scrollIntoViewIfNeeded()
    await expect(save).toBeInViewport()
    await setCssZoom(admin, 1)
  })

  test('the effective 960px layout of a 200% browser zoom keeps editors and the task overlay usable', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')

    // Real Chromium device metrics: a 1920x1080 screen at 200% zoom has a
    // 960x540 CSS layout viewport at devicePixelRatio 2. Unlike
    // `Emulation.setPageScaleFactor` (visual viewport only) and unlike CSS
    // `zoom`, media/container queries and `vw` units really reflow here.
    await page.setViewportSize({ width: 1920, height: 1080 })
    const restore = await emulateBrowserZoomLayout(page)
    try {
      expect(await page.evaluate(() => window.innerWidth)).toBe(960)
      expect(await page.evaluate(() => window.devicePixelRatio)).toBe(2)

      // 960 - 232 sidebar - 48 padding = 680 usable: the studio collapses to
      // one column and switches to the compact module select.
      await navigate(page, `/admin/boards/${fixture.boardUuid}`)
      await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
      await expect.poll(() => pageContentWidth(page)).toBe(680)
      expect(await gridTracks(page.locator('[data-slot="studio-content"]'))).toBe(1)
      await expect(page.locator('.studio-module-select')).toBeVisible()
      await expect(page.locator('.studio-modules')).toBeHidden()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(960)

      // The board editor stacks at 680px, its save action stays reachable and
      // the form is still the document's only scroller.
      const boardForm = await openBoardEditor(page, fixture.boardUuid)
      await assertAuthoringStacked(boardForm, 680)
      await assertPageIsTheScroller(boardForm)
      const save = boardForm.getByRole('button', { name: 'Save changes' })
      await save.scrollIntoViewIfNeeded()
      await expect(save).toBeInViewport()
      await screenshot(page, 'board-editor-960-effective-200zoom')
      await leaveEditor(page, boardForm)

      // The organizer preview stacks at 912px as well (the task route is a
      // participant surface, so it has no shell sidebar); its rail keeps the
      // explanation and still offers no participant form or own history.
      await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}/tasks/${fixture.firstTaskUuid}`)
      await expect(page.getByRole('heading', { name: 'Workspace task 1' })).toBeVisible()
      const taskMain = page.locator('[data-slot="workspace-main"]')
      const taskAside = page.locator('[data-slot="workspace-aside"]')
      expect(Math.abs((await box(taskMain)).width - 912)).toBeLessThanOrEqual(1)
      expect(Math.abs((await box(taskAside)).width - 912)).toBeLessThanOrEqual(1)
      expect((await box(taskAside)).top).toBeGreaterThanOrEqual((await box(taskMain)).bottom - 1)
      await expect(page.getByText('Organizer preview')).toBeVisible()
      await expect(page.getByRole('textbox', { name: 'Flag', exact: true })).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(960)
      await capture(page, 'task-preview-960-effective-200zoom')

      // The modal-first overlay still fits the effective viewport: 760px with
      // 100px clearance on both sides, one inner scroller.
      await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}?task=${fixture.firstTaskUuid}`)
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      const dialogBox = await box(dialog)
      expect(Math.abs(dialogBox.width - 760)).toBeLessThanOrEqual(1)
      expect(dialogBox.left).toBeGreaterThanOrEqual(24)
      expect(960 - dialogBox.right).toBeGreaterThanOrEqual(24)
      await expect(dialog.locator('[data-slot="task-reader-body"]')).toHaveCount(1)
      await expect(dialog.locator('[data-slot="task-dialog-header"]')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(960)
      await screenshot(page, 'task-modal-960-effective-200zoom')
    } finally {
      await restore()
    }
  })

  test('board editor authors exact Unicode bytes, counts runes and saves once', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    await page.setViewportSize({ width: 1440, height: 900 })

    const form = await openBoardEditor(page, fixture.boardUuid)
    // Direct authoring: no outer Write/Preview tabs anywhere on this surface.
    await expect(page.getByRole('tab')).toHaveCount(0)
    const editor = form.locator('.ProseMirror')
    await expect(editor).toHaveCount(1)
    await editor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('Direct authoring')
    await expect(editor).toContainText('Direct authoring')

    // Source mode holds the exact bytes, including multi-byte characters.
    const exact = [
      '# Ünïcode 🎯',
      '',
      'Emoji: 🎯🎯 and combining é',
      '',
      '```python',
      'print("héllo")',
      '```',
    ].join('\n')
    await form.getByRole('button', { name: 'Source mode' }).click()
    const source = form.locator('#board-description')
    await source.fill(exact)
    const runes = Array.from(exact).length
    const utf16 = exact.length
    expect(utf16).toBeGreaterThan(runes)
    await expect(form.locator('.markdown-editor-shell')).toContainText(`${runes} / 50000`)

    // 25,001 emoji are 50,002 UTF-16 units but only 25,001 Go runes, so the
    // form is still valid: the counter must count code points.
    await source.fill('🎯'.repeat(25_001))
    await expect(form.locator('.markdown-editor-shell')).toContainText('25001 / 50000')
    await expect(form.getByRole('alert')).toHaveCount(0)

    // One more rune crosses the 50,000 limit; the form owns one message.
    await source.fill('🎯'.repeat(50_001))
    const alert = form.getByRole('alert').filter({ hasText: 'at most 50,000 characters' })
    await expect(alert).toHaveCount(1)
    await expect(form.locator('.markdown-editor-shell')).toContainText('50001 / 50000')
    const describedBy = await source.getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    await expect(form.locator(`#${describedBy}`)).toContainText('at most 50,000 characters')
    expect(await source.getAttribute('aria-invalid')).toBe('true')

    let patches = 0
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes(`/admin/boards/${fixture.boardUuid}`)) {
        patches += 1
      }
    })
    await form.getByRole('button', { name: 'Save changes' }).click()
    await expect(alert).toHaveCount(1)
    await page.waitForTimeout(300)
    expect(patches).toBe(0)

    // A valid payload saves exactly once, stays on the page and stores the
    // exact bytes.
    await source.fill(exact)
    await expect(alert).toHaveCount(0)
    await form.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved')).toBeVisible()
    expect(patches).toBe(1)
    const stored = await json<{ description: string }>(
      page.request,
      'GET',
      `/admin/boards/${fixture.boardUuid}`,
      undefined,
      adminToken,
    )
    expect(stored.description).toBe(exact)

    // Reopening shows the same bytes; cancelling never rewrites them.
    const reopened = await openBoardEditor(page, fixture.boardUuid)
    await reopened.getByRole('button', { name: 'Source mode' }).click()
    expect(await reopened.locator('#board-description').inputValue()).toBe(exact)
    await reopened.getByRole('link', { name: 'Cancel' }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${fixture.boardUuid}`))
    await expect(page.getByRole('button', { name: 'Discard changes' })).toHaveCount(0)
    expect(patches).toBe(1)
  })

  test('navigation and resizes add no duplicate editor, request or hidden form target', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'chromium', 'Desktop geometry runs in the chromium project')
    let boardGets = 0
    page.on('request', (request) => {
      if (
        request.method() === 'GET'
        && new RegExp(`/api/v2/admin/boards/${fixture.boardUuid}$`).test(request.url())
      ) {
        boardGets += 1
      }
    })

    await page.setViewportSize({ width: 1920, height: 1080 })
    await navigate(page, `/admin/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    // No editor or form field is mounted outside an authoring page.
    await expect(page.locator('.ProseMirror')).toHaveCount(0)
    await expect(page.locator('#board-name, #module-name, #task-title')).toHaveCount(0)
    const afterLoad = boardGets

    // Responsive resizes reflow only: no refetch, no second mount.
    for (const [width, usable] of [[1440, 1160], [1024, 744], [1920, 1552]] as const) {
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(() => pageContentWidth(page)).toBe(usable)
    }
    expect(boardGets).toBe(afterLoad)
    await expect(page.locator('.ProseMirror')).toHaveCount(0)

    // The Studio's own "Create module" entry opens the editor page with exactly
    // one editor and no orphan focus target behind.
    await page.getByRole('link', { name: 'Create module' }).first().click()
    await expect(page.getByRole('heading', { name: 'Create module' })).toBeVisible()
    await expect(page.locator('.ProseMirror')).toHaveCount(1)
    await leaveEditor(page, page.locator('form.authoring-body'))
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await expect(page.locator('.ProseMirror')).toHaveCount(0)
    await expect(page.locator('[role="dialog"]')).toHaveCount(0)
    await expect(page.locator('#module-name')).toHaveCount(0)

    // SPA navigation away and back: one page form each time, no stale editor.
    // The participant shell has no sidebar, so the account menu is the real
    // route from a participant page into platform administration.
    await page.getByRole('link', { name: 'Boards', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Boards', exact: true })).toBeVisible()
    await expect(page.locator('.ProseMirror')).toHaveCount(0)
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('menuitem', { name: 'Platform administration' }).click()
    await expect(page).toHaveURL(/\/admin\/boards$/)
    await page.getByRole('link', { name: 'Users', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Users', exact: true })).toBeVisible()
    await expect(page.locator('.ProseMirror')).toHaveCount(0)
    await expect(page.locator('[role="dialog"]')).toHaveCount(0)
  })

  test('phone catalog and board lists use one column at 375', async () => {
    const page = adminPage
    test.skip(test.info().project.name !== 'phone', 'Phone geometry runs in the 375px phone project')

    await navigate(page, '/admin/templates')
    await expect(page.getByRole('heading', { name: 'Deployment templates' })).toBeVisible()
    const rows = page.locator('main a[href^="/admin/templates/"]')
    const count = await rows.count()
    expect(count).toBeGreaterThanOrEqual(1)
    expect(await cardTracks(rows)).toEqual({ columns: 1, rows: count })
    expect((await box(rows.first())).width).toBeLessThanOrEqual(343)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await capture(page, 'admin-templates-375')

    await navigate(page, '/admin/boards')
    await expect(page.getByRole('heading', { name: 'Boards', exact: true })).toBeVisible()
    const boardRows = page.locator('main a[href^="/admin/boards/"]')
    const boardCount = await boardRows.count()
    expect(boardCount).toBeGreaterThanOrEqual(3)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await capture(page, 'admin-boards-375')
  })

  test('participant board and module grids fall back at 375', async () => {
    const page = participantPage!
    test.skip(test.info().project.name !== 'phone', 'Phone geometry runs in the 375px phone project')
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')

    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(page, fixture.joinCode)

    // The board page is one membership-first column: 343px of content with the
    // module grid in a single track.
    expect(await pageContentWidth(page)).toBe(343)
    const boardCards = page.locator('[data-slot="board-modules"] .workspace-card-grid > *')
    await expect(boardCards).toHaveCount(4)
    expect(await cardTracks(boardCards)).toEqual({ columns: 1, rows: 4 })
    expect((await box(boardCards.first())).width).toBeLessThanOrEqual(343)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await capture(page, 'board-participant-375')

    // The dense tile grid keeps its 148px minimum below 720px, so 343px holds
    // two tracks: floor((343 + 8) / 156).
    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace FLAG' })).toBeVisible()
    const taskTiles = page.locator('[data-slot="module-tasks"] .module-task-grid__item')
    await expect(taskTiles).toHaveCount(6)
    const container = await page.locator('[data-slot="module-tasks"]').evaluate((element) => element.clientWidth)
    expect(container).toBe(343)
    expect(await gridTracks(taskTiles.first().locator('xpath=..'))).toBe(Math.floor((343 + 8) / 156))
    expect((await box(taskTiles.first())).width).toBeGreaterThanOrEqual(148)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await capture(page, 'module-participant-375')
  })

  test('participant task stacks at 375 with one 44px form and a reachable history', async () => {
    const page = participantPage!
    test.skip(test.info().project.name !== 'phone', 'Phone geometry runs in the 375px phone project')
    test.skip(!participantUser || !participantPass, 'E2E_PARTICIPANT_USERNAME/PASSWORD are required')

    // Join first so the task read succeeds even when this test runs in
    // isolation; joinBoard skips silently when the account is already in.
    await page.setViewportSize({ width: 375, height: 812 })
    await navigate(page, `/boards/${fixture.boardUuid}`)
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()
    await joinBoard(page, fixture.joinCode)
    await navigate(page, `/boards/${fixture.boardUuid}/modules/${fixture.flagModuleUuid}/tasks/${fixture.firstTaskUuid}`)
    await expect(page.getByRole('heading', { name: 'Workspace task 1' })).toBeVisible()
    const main = page.locator('[data-slot="workspace-main"]')
    const aside = page.locator('[data-slot="workspace-aside"]')
    expect(Math.abs((await box(main)).width - 343)).toBeLessThanOrEqual(1)
    expect(Math.abs((await box(aside)).width - 343)).toBeLessThanOrEqual(1)
    expect((await box(aside)).top).toBeGreaterThanOrEqual((await box(main)).bottom - 1)

    // Exactly one submission form, with phone-sized controls.
    const flag = page.getByRole('textbox', { name: 'Flag', exact: true })
    await expect(flag).toHaveCount(1)
    expect((await box(flag)).height).toBeGreaterThanOrEqual(44)
    const submit = page.getByRole('button', { name: 'Submit flag' })
    await expect(submit).toHaveCount(1)
    expect((await box(submit)).height).toBeGreaterThanOrEqual(44)

    // The full-width history below the workspace stays reachable and the page
    // never scrolls horizontally.
    const history = page.getByRole('heading', { name: 'Your submissions' })
    await history.scrollIntoViewIfNeeded()
    await expect(history).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
    await capture(page, 'task-participant-375')
  })
})
