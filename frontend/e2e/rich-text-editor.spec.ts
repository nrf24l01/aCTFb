import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'

/**
 * Real authoring acceptance against the real backend and the real Vue app.
 *
 *   ACTFB_E2E=1 \
 *   E2E_BASE_URL=http://127.0.0.1:5173 \
 *   E2E_API_URL=http://127.0.0.1:8080/api/v2 \
 *   E2E_ADMIN_USERNAME=... E2E_ADMIN_PASSWORD=... \
 *   [E2E_PARTICIPANT_USERNAME=... E2E_PARTICIPANT_PASSWORD=...] \
 *   bun run test:e2e -- rich-text-editor.spec.ts
 *
 * The CI default-profile runner supplies all of these, so the spec executes
 * there rather than skipping. Board/module/task fixtures are created through
 * the real HTTP API and the UI; no SQL and no token in browser storage.
 *
 * Since the v3 quality pass every authoring surface is a full page sharing one
 * `[data-slot="authoring-layout"]` form (`/admin/boards/:uuid/settings`,
 * `.../modules/new`, `.../modules/:uuid/edit`, `.../tasks/new`,
 * `.../tasks/:uuid/edit`), reached from the Board Studio and its content list.
 * The measured contract is unchanged: exact Markdown bytes are authored in the
 * real Tiptap editor, persisted by one real request, re-read byte-for-byte and
 * rendered read-only for participants.
 */
const enabled = process.env.ACTFB_E2E === '1'
const apiUrl = (process.env.E2E_API_URL || 'http://127.0.0.1:8080/api/v2').replace(/\/+$/, '')
const baseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173'
const adminUser = process.env.E2E_ADMIN_USERNAME ?? ''
const adminPass = process.env.E2E_ADMIN_PASSWORD ?? ''

interface Fixture {
  boardUuid: string
  boardName: string
  joinCode: string
  moduleUuid: string
  taskUuid: string
  participant: { username: string; password: string }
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
 * The access token from the browser session. The UI already signed in, so this
 * uses the refresh cookie through the app origin instead of a second password
 * login (the production login limiter is 10/minute per IP).
 */
async function accessToken(page: Page): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await page.request.post('/api/v2/auth/refresh', { headers: { Origin: baseUrl } })
    if (response.status() === 429 && attempt === 0) {
      const after = response.headers()['retry-after'] ?? ''
      const delay = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now()
      await page.waitForTimeout(Number.isFinite(delay) ? Math.max(1000, delay) : 61_000)
      continue
    }
    if (!response.ok()) throw new Error(`token refresh failed (HTTP ${response.status()})`)
    return ((await response.json()) as { accessToken: string }).accessToken
  }
  throw new Error('Token refresh remained rate limited')
}
async function ensureParticipant(request: APIRequestContext): Promise<{ username: string; password: string }> {
  const username = process.env.E2E_PARTICIPANT_USERNAME
  const password = process.env.E2E_PARTICIPANT_PASSWORD
  if (username && password) return { username, password }

  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`
  const created = {
    username: `e2e_md_${suffix}`.slice(0, 32),
    password: `E2e-markdown-${suffix}`,
  }
  const response = await request.post(`${apiUrl}/auth/register`, {
    data: {
      email: `${created.username}@example.test`,
      username: created.username,
      password: created.password,
    },
  })
  if (!response.ok()) {
    throw new Error(`participant registration failed: ${response.status()} ${await response.text()}`)
  }
  return created
}

/**
 * `refresh` is rate limited per IP (60/minute) and every hard navigation boots
 * the SPA, which refreshes the access token once. A navigation that lands on the
 * sign-in page because of a RATE_LIMITED refresh waits out the window and
 * retries instead of reporting an authoring failure; a real session loss still
 * surfaces on the next assertion.
 */
async function navigate(page: Page, path: string): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.goto(path)
    await page.locator('main').waitFor({ state: 'visible' })
    if (!new URL(page.url()).pathname.startsWith('/sign-in')) return
    if (await page.getByText(/Too many attempts/).count() === 0) return
    await page.waitForTimeout(16_000)
  }
}

async function signIn(page: Page, username: string, password: string): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.goto('/sign-in')
    await page.locator('#sign-in-username').fill(username)
    await page.locator('#sign-in-password').fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    const signedIn = await expect(page).toHaveURL(/\/boards/, { timeout: 8_000 }).then(() => true).catch(() => false)
    if (signedIn) return
    // The login IP limiter is 10/minute. Wait for the window instead of
    // weakening the production limiter.
    if (attempt === 0) await page.waitForTimeout(61_000)
  }
  await expect(page).toHaveURL(/\/boards/)
}

async function pasteHtml(page: Page, selector: string, html: string): Promise<void> {
  await page.locator(selector).evaluate((element, payload) => {
    const data = new DataTransfer()
    data.setData('text/html', payload)
    data.setData('text/plain', 'x')
    element.dispatchEvent(new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: data,
    }))
  }, html)
}

/**
 * v3 authoring surfaces are full pages reached from the Board Studio. The board
 * settings section owns the `Edit board` link, so the real UI path is walked
 * here rather than a hard-coded deep link.
 */
async function openBoardEditor(page: Page, boardUuid: string, boardName: string): Promise<Locator> {
  await navigate(page, `/admin/boards/${boardUuid}?section=settings`)
  await expect(page.getByRole('heading', { name: boardName })).toBeVisible()
  await page.getByRole('link', { name: 'Edit board' }).click()
  await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}/settings$`))
  await expect(page.getByRole('heading', { name: 'Edit board' })).toBeVisible()
  const form = page.locator('form.authoring-body')
  await expect(form.locator('.ProseMirror')).toBeVisible()
  return form
}

async function openModuleEditor(page: Page, boardUuid: string, moduleUuid: string): Promise<Locator> {
  await navigate(page, `/admin/boards/${boardUuid}/modules/${moduleUuid}/edit`)
  await expect(page.getByRole('heading', { name: 'Edit module' })).toBeVisible()
  const form = page.locator('form.authoring-body')
  await expect(form.locator('#module-name')).toBeVisible()
  await expect(form.locator('.ProseMirror')).toBeVisible()
  return form
}

async function openTaskEditor(page: Page, boardUuid: string, moduleUuid: string, taskUuid: string): Promise<Locator> {
  await navigate(page, `/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${taskUuid}/edit`)
  await expect(page.getByRole('heading', { name: 'Edit task' })).toBeVisible()
  await expect(page.locator('#task-title')).toBeVisible()
  await expect(page.locator('.ProseMirror')).toBeVisible()
  return page.locator('form').first()
}

/**
 * Choose a fenced-code language through the real toolbar.
 *
 * The language combobox is rendered only while the caret is inside a code
 * block, so the observable precondition is the toolbar's own pressed state —
 * not a timeout, a retry or a global `networkidle` wait. The popup is then
 * awaited through its `aria-expanded` state before the option is clicked.
 */
async function selectCodeLanguage(scope: Locator, label: string): Promise<void> {
  const codeBlock = scope.getByRole('button', { name: 'Code block' })
  // `aria-pressed` is the toggle's own state; `data-state` belongs to the
  // tooltip wrapper, so it is not the pressed condition.
  await expect(codeBlock).toHaveAttribute('aria-pressed', 'true')
  // The formatting controls cancel the browser's default mousedown, so the
  // contenteditable keeps focus and the caret stays inside the new block. If
  // that invariant regresses, fail here with the cause instead of letting the
  // next keystrokes land in the previous paragraph.
  await expect(scope.locator('.ProseMirror')).toBeFocused()
  // While the listbox is open reka-ui hides the rest of the tree from the
  // accessibility tree (the surrounding role stops resolving), so the trigger
  // and the option are addressed at page level and by their stable attributes.
  const page = scope.page()
  const combobox = page.locator('[data-slot="select-trigger"][aria-label="Code language"]')
  await expect(combobox).toHaveCount(1)
  await expect(combobox).toHaveAttribute('aria-expanded', 'false')
  await combobox.click()
  await expect(combobox).toHaveAttribute('aria-expanded', 'true')
  const option = page.getByRole('option', { name: label, exact: true })
  await expect(option).toBeVisible()
  await option.click()
  await expect(combobox).toHaveAttribute('aria-expanded', 'false')
  await expect(combobox).toContainText(label)
}

test.describe('rich-text authoring acceptance', () => {
  test.skip(!enabled, 'Set ACTFB_E2E=1 with a real backend to run browser acceptance')
  test.describe.configure({ mode: 'serial' })

  let fixture: Fixture
  let token: string

  test.beforeAll(async ({ request }) => {
    if (!adminUser || !adminPass) throw new Error('E2E_ADMIN_USERNAME and E2E_ADMIN_PASSWORD are required')
    const participant = await ensureParticipant(request)
    fixture = {
      boardUuid: '',
      boardName: '',
      joinCode: '',
      moduleUuid: '',
      taskUuid: '',
      participant,
    }
  })

  test('authors all four surfaces, persists exact Markdown and renders it read-only', async ({ page }) => {
    // ---- Board description through the real board settings page ------------
    await signIn(page, adminUser, adminPass)
    token = await accessToken(page)

    // Public pages must not download the editor. The dev server serves the
    // component module directly; the built chunk is measured in the report.
    const requested: string[] = []
    page.on('request', (request) => requested.push(request.url()))
    await navigate(page, '/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(requested.some((url) => url.includes('MarkdownEditor.vue'))).toBe(false)

    const suffix = `${Date.now()}`
    const board = await json<{ uuid: string }>(page.request, 'POST', '/admin/boards', {
      slug: `e2e-md-${suffix}`,
      name: `E2E Markdown ${suffix}`,
      description: 'API board description',
      participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN',
      visibility: 'PUBLIC',
      rating: { visibility: 'PUBLIC' },
      startsAt: new Date(Date.now() - 60_000).toISOString(),
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    }, token)
    const join = await json<{ code: string }>(
      page.request,
      'POST',
      `/admin/boards/${board.uuid}/join-code`,
      {},
      token,
    )
    fixture.boardUuid = board.uuid
    fixture.boardName = `E2E Markdown ${suffix}`
    fixture.joinCode = join.code

    const boardForm = await openBoardEditor(page, fixture.boardUuid, fixture.boardName)
    expect(requested.some((url) => url.includes('MarkdownEditor.vue'))).toBe(true)

    if ((page.viewportSize()?.width ?? 1280) <= 400) {
      // Phone: the formatting toolbar stays usable inside the page column (it
      // wraps instead of scrolling) and the editor never widens the document.
      // The page itself is the only scroller now, so there is no inner
      // `.overflow-y-auto` region to measure.
      const toolbar = boardForm.getByRole('toolbar', { name: 'Formatting' })
      expect(await toolbar.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
      const column = await boardForm.locator('[data-slot="authoring-main"]').evaluate((element) => element.clientWidth)
      expect(column).toBe(343)
      expect(await boardForm.locator('.ProseMirror').evaluate((element) => element.clientWidth))
        .toBeLessThanOrEqual(column)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
      await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible()
    }

    await boardForm.locator('.ProseMirror').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('Board ')
    await page.keyboard.press('Control+b')
    await page.keyboard.type('bold')
    await page.keyboard.press('Control+b')
    let boardPatches = 0
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().endsWith(`/admin/boards/${fixture.boardUuid}`)) {
        boardPatches += 1
      }
    })
    await boardForm.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved')).toBeVisible()
    // One surface, one write.
    expect(boardPatches).toBe(1)

    const storedBoard = await json<{ description: string }>(
      page.request, 'GET', `/admin/boards/${fixture.boardUuid}`, undefined, token,
    )
    expect(storedBoard.description).toContain('**bold**')

    // ---- Module description, including a Python code block -----------------
    await navigate(page, `/admin/boards/${fixture.boardUuid}/modules/new`)
    await expect(page.getByRole('heading', { name: 'Create module' })).toBeVisible()
    const moduleForm = page.locator('form.authoring-body')
    await expect(moduleForm.locator('#module-name')).toBeVisible()
    await moduleForm.locator('#module-name').fill('Rich module')
    await moduleForm.locator('.ProseMirror').click()
    await page.keyboard.type('Module ')
    await page.keyboard.press('Control+b')
    await page.keyboard.type('bold')
    await page.keyboard.press('Control+b')
    await page.keyboard.press('Enter')
    await expect(moduleForm.locator('.ProseMirror p')).toHaveCount(2)
    await moduleForm.getByRole('button', { name: 'Code block' }).click()
    await page.keyboard.type('def f():')
    await page.keyboard.press('Enter')
    await page.keyboard.type('  return 1')
    await selectCodeLanguage(moduleForm, 'Python')

    // Add a heading and a GFM table through Source mode; both are supported
    // Markdown, so returning to Visual keeps them.
    await moduleForm.getByRole('button', { name: 'Source mode' }).click()
    const moduleSourceBox = moduleForm.locator('#module-description')
    const moduleSourceText = await moduleSourceBox.inputValue()
    expect(moduleSourceText).toContain('```python')
    await moduleSourceBox.fill(
      `${moduleSourceText}\n\n## Module heading\n\n| name | value |\n| :-- | --: |\n| a | b |`,
    )
    await moduleForm.getByRole('button', { name: 'Visual mode' }).click()
    await expect(moduleForm.locator('.ProseMirror h2')).toBeVisible()

    // Direct authoring: the Visual editor itself must show the published
    // formatting (the shared `.markdown-editor .ProseMirror` typography),
    // including a styled code block, a real heading and a bordered table. There
    // is no outer Preview tab any more.
    await expect(page.getByRole('tab')).toHaveCount(0)
    const moduleEditor = moduleForm.locator('.ProseMirror')
    await expect(moduleEditor.locator('pre').first()).toBeVisible()
    expect(await moduleEditor.locator('pre').first().evaluate((element) =>
      getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
    expect(await moduleEditor.locator('pre').first().evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).paddingLeft))).toBeGreaterThan(0)
    expect(await moduleEditor.locator('strong').first().evaluate((element) =>
      Number.parseInt(getComputedStyle(element).fontWeight, 10))).toBeGreaterThanOrEqual(600)
    const editorHeadingSize = await moduleEditor.locator('h2').first().evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).fontSize))
    const editorBodySize = await moduleEditor.locator('p').first().evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).fontSize))
    expect(editorHeadingSize).toBeGreaterThan(editorBodySize)
    expect(await moduleEditor.locator('td').first().evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).borderTopWidth))).toBeGreaterThanOrEqual(1)

    let modulePosts = 0
    page.on('request', (request) => {
      if (
        request.method() === 'POST'
        && request.url().endsWith(`/admin/boards/${fixture.boardUuid}/modules`)
      ) {
        modulePosts += 1
      }
    })
    await moduleForm.getByRole('button', { name: 'Create module' }).click()
    // A created module is not published content: the same shared form continues
    // on the module's own edit route, so the author sees the saved draft. The
    // route records differ, so the page is fresh and only the URL plus the
    // persisted record prove the single write.
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${fixture.boardUuid}/modules/[0-9a-f-]{36}/edit$`))
    await expect(page.getByRole('heading', { name: 'Edit module' })).toBeVisible()
    expect(modulePosts).toBe(1)
    const createdModuleUuid = /\/modules\/([0-9a-f-]{36})\/edit$/.exec(new URL(page.url()).pathname)![1]

    const modules = await json<{ items: Array<{ uuid: string; name: string }> }>(
      page.request, 'GET', `/admin/boards/${fixture.boardUuid}/modules?limit=100`, undefined, token,
    )
    const listedModule = modules.items.find((module) => module.name === 'Rich module')
    expect(listedModule).toBeTruthy()
    expect(listedModule!.uuid).toBe(createdModuleUuid)
    fixture.moduleUuid = createdModuleUuid

    const storedModule = await json<{ description: string }>(
      page.request,
      'GET',
      `/admin/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}`,
      undefined,
      token,
    )
    expect(storedModule.description).toContain('**bold**')
    expect(storedModule.description).toContain('```python')

    // Reopen unchanged: Source must show the exact stored bytes.
    const reopenedModule = await openModuleEditor(page, fixture.boardUuid, fixture.moduleUuid)
    await reopenedModule.getByRole('button', { name: 'Source mode' }).click()
    const moduleSource = await reopenedModule.locator('#module-description').inputValue()
    expect(moduleSource).toBe(storedModule.description)
    await reopenedModule.getByRole('link', { name: 'Cancel' }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${fixture.boardUuid}\\?section=content`))
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()

    // ---- Task description with a styled paste and a code block -------------
    await navigate(page, `/admin/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}/tasks/new`)
    await expect(page.getByRole('heading', { name: 'New task' })).toBeVisible()
    const taskForm = page.locator('form').first()
    await expect(taskForm.locator('#task-title')).toBeVisible()
    await taskForm.locator('#task-title').fill('Rich flag')
    await taskForm.locator('#task-category').fill('misc')
    await taskForm.locator('.ProseMirror').click()
    await page.keyboard.type('Paste ')
    await pasteHtml(page, '.ProseMirror', '<b style="color:red" onclick="window.__xss=1">x</b>')
    await expect(taskForm.locator('.ProseMirror strong')).toHaveText('x')
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await expect(taskForm.locator('.ProseMirror p')).toHaveCount(2)
    await taskForm.getByRole('button', { name: 'Code block' }).click()
    await page.keyboard.type('def g():')
    await page.keyboard.press('Enter')
    await page.keyboard.type('  return 2')
    await selectCodeLanguage(taskForm, 'Python')
    // The submission policy and the participant visibility are separate tabs,
    // so the flag answer and the publish decision are set on their own sections.
    await page.getByRole('tab', { name: 'Submission' }).click()
    await expect(page.locator('#task-answers')).toBeVisible()
    await page.locator('#task-answers').fill('flag{rich_text}')
    await page.getByRole('tab', { name: 'Settings' }).click()
    await page.getByRole('checkbox', { name: 'Visible to participants' }).click()
    let taskPosts = 0
    page.on('request', (request) => {
      if (
        request.method() === 'POST'
        && request.url().endsWith(`/admin/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}/tasks`)
      ) {
        taskPosts += 1
      }
    })
    await page.getByRole('button', { name: 'Save draft' }).click()
    // Saving a new draft is not publishing it: the shared form continues on the
    // draft's own edit route. That route is a different record, so the page
    // remounts and the transient banner is gone; the single write and the
    // persisted bytes below are the acceptance evidence.
    await expect(page).toHaveURL(
      new RegExp(`/admin/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}/tasks/[0-9a-f-]{36}/edit$`),
    )
    await expect(page.getByRole('heading', { name: 'Edit task' })).toBeVisible()
    expect(taskPosts).toBe(1)
    await expect(page.getByRole('checkbox', { name: 'Visible to participants' })).toBeChecked()
    const createdTaskUuid = /\/tasks\/([0-9a-f-]{36})\/edit$/.exec(new URL(page.url()).pathname)![1]

    const tasks = await json<{ items: Array<{ uuid: string; title: string }> }>(
      page.request,
      'GET',
      `/admin/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}/tasks?limit=100`,
      undefined,
      token,
    )
    const listedTask = tasks.items.find((task) => task.title === 'Rich flag')
    expect(listedTask).toBeTruthy()
    expect(listedTask!.uuid).toBe(createdTaskUuid)
    fixture.taskUuid = createdTaskUuid

    const storedTask = await json<{ description: string }>(
      page.request,
      'GET',
      `/admin/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}/tasks/${fixture.taskUuid}`,
      undefined,
      token,
    )
    expect(storedTask.description).toContain('**x**')
    expect(storedTask.description).not.toContain('style=')
    expect(storedTask.description).not.toContain('javascript:')
    expect(storedTask.description).toContain('```python')

    // Reopen unchanged: exact stored bytes, then cancel without a rewrite.
    const taskEdit = await openTaskEditor(page, fixture.boardUuid, fixture.moduleUuid, fixture.taskUuid)
    await taskEdit.getByRole('button', { name: 'Source mode' }).click()
    expect(await page.locator('#task-description').inputValue()).toBe(storedTask.description)
    await taskEdit.getByRole('link', { name: 'Cancel' }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${fixture.boardUuid}\\?section=content`))
    await expect(page.getByRole('heading', { name: fixture.boardName })).toBeVisible()

    // ---- Over-limit description cannot be saved, and the error is visible ---
    const limitForm = await openModuleEditor(page, fixture.boardUuid, fixture.moduleUuid)
    await limitForm.getByRole('button', { name: 'Source mode' }).click()
    await limitForm.locator('#module-description').fill('x'.repeat(50_001))

    // One owner for the message: the editor does not duplicate the parent alert.
    const limitAlert = limitForm.getByRole('alert').filter({ hasText: 'at most 50,000 characters' })
    await expect(limitAlert).toHaveCount(1)
    const describedBy = await limitForm.locator('#module-description').getAttribute('aria-describedby')
    expect(describedBy).toBeTruthy()
    await expect(limitForm.locator(`#${describedBy}`)).toContainText('at most 50,000 characters')
    expect(await limitForm.locator('#module-description').getAttribute('aria-invalid')).toBe('true')

    // The form-owned message stays visible while the author is in Source mode,
    // and the editor does not duplicate it.
    await expect(page.getByRole('tab')).toHaveCount(0)
    let modulePatches = 0
    page.on('request', (request) => {
      if (request.method() === 'PATCH' && request.url().includes(`/modules/${fixture.moduleUuid}`)) {
        modulePatches += 1
      }
    })
    await limitForm.getByRole('button', { name: 'Save changes' }).click()
    await expect(limitAlert).toHaveCount(1)
    await page.waitForTimeout(300)
    expect(modulePatches).toBe(0)
    await limitForm.getByRole('link', { name: 'Cancel' }).click()
    await expect(page.getByText('Discard module changes?')).toBeVisible()
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await expect(page.getByText('Discard module changes?')).toBeHidden()
    // The discard really leaves the editor: the URL is the Studio again.
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${fixture.boardUuid}\\?section=content`))

    // ---- Site introduction -------------------------------------------------
    await navigate(page, '/admin/site')
    await expect(page.locator('.ProseMirror')).toBeVisible()
    await page.locator('.ProseMirror').click()
    await page.keyboard.press('Control+a')
    await page.keyboard.type('Site ')
    await page.keyboard.press('Control+b')
    await page.keyboard.type('bold')
    await page.keyboard.press('Control+b')
    // The direct Visual editor shows the formatted result; no Preview tab.
    await expect(page.getByRole('tab')).toHaveCount(0)
    await expect(page.locator('.ProseMirror strong').first()).toHaveText('bold')
    expect(await page.locator('.ProseMirror strong').first().evaluate((element) =>
      Number.parseInt(getComputedStyle(element).fontWeight, 10))).toBeGreaterThanOrEqual(600)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Saved.')).toBeVisible()
    await navigate(page, '/')
    await expect(page.locator('.markdown-body')).toContainText('Site bold')
    await expect(page.locator('.markdown-body strong').first()).toHaveText('bold')

    // ---- Publish, then a real participant reads all three pages ------------
    await json(page.request, 'POST', `/admin/boards/${fixture.boardUuid}/actions`, { action: 'PUBLISH' }, token)

    const participantContext = await page.context().browser()!.newContext()
    try {
      const participant = await participantContext.newPage()
      await signIn(participant, fixture.participant.username, fixture.participant.password)
      await navigate(participant, `/boards/${fixture.boardUuid}`)
      // The v3 board page joins through the "Join this board" entry.
      await participant.getByRole('button', { name: 'Join this board' }).click()
      await participant.getByLabel('Board code').fill(fixture.joinCode)
      await participant.getByRole('button', { name: 'Join', exact: true }).click()
      await expect(participant.getByText('Joined', { exact: true })).toBeVisible()

      await expect(participant.locator('.markdown-body')).toContainText('Board bold')
      await expect(participant.locator('.markdown-body strong').first()).toHaveText('bold')
      expect(await participant.locator('body').innerText()).not.toContain('**bold**')

      await navigate(participant, `/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}`)
      await expect(participant.locator('.markdown-body')).toContainText('Module bold')
      await expect(participant.locator('.markdown-body strong').first()).toHaveText('bold')
      await expect(participant.locator('.markdown-body .hljs-keyword').first()).toBeVisible()
      expect(await participant.locator('.markdown-body pre').first().evaluate((element) =>
        getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
      const readerHeadingSize = await participant.locator('.markdown-body h2').first().evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).fontSize))
      const readerBodySize = await participant.locator('.markdown-body p').first().evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).fontSize))
      expect(readerHeadingSize).toBeGreaterThan(readerBodySize)
      expect(await participant.locator('.markdown-body td').first().evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).borderTopWidth))).toBeGreaterThanOrEqual(1)
      expect(await participant.locator('body').innerText()).not.toContain('```')

      await navigate(
        participant,
        `/boards/${fixture.boardUuid}/modules/${fixture.moduleUuid}/tasks/${fixture.taskUuid}`,
      )
      const description = participant.locator('section[aria-label="Task description"] article')
      await expect(description).toHaveClass(/markdown-body/)
      await expect(description.locator('.hljs-keyword').first()).toBeVisible()
      await expect(description).toContainText('Paste x')
      expect(await description.locator('pre').first().evaluate((element) =>
        getComputedStyle(element).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
      expect(await description.locator('strong').first().evaluate((element) =>
        Number.parseInt(getComputedStyle(element).fontWeight, 10))).toBeGreaterThanOrEqual(600)
      expect(await description.innerText()).not.toContain('```')
      expect(await description.innerText()).not.toContain('**x**')
      expect(await description.locator('[style], [onclick], script').count()).toBe(0)
      expect(await participant.locator('.ProseMirror').count()).toBe(0)
    } finally {
      await participantContext.close()
    }
  })
})
