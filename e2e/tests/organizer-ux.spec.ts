import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const fullStack = process.env.E2E_FULL_STACK === '1'
const base = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173'
const adminUser = process.env.E2E_ADMIN_USERNAME || ''
const adminPass = process.env.E2E_ADMIN_PASSWORD || ''
const studentUser = process.env.E2E_STUDENT_USERNAME || ''
const studentPass = process.env.E2E_STUDENT_PASSWORD || ''
const pgContainer = process.env.E2E_DB_CONTAINER || ''
const pgUser = process.env.E2E_PG_USER || ''
const pgDatabase = process.env.E2E_PG_DB || ''

/**
 * Organizer UX acceptance. Everything here drives the real Vue app against the
 * real backend; no route is intercepted and no response is stubbed.
 *
 * The V4 admin surface is page-first: boards, modules and tasks are authored on
 * dedicated routes (`/admin/boards/new`, `/admin/boards/:uuid/modules/:uuid/
 * tasks/new`, …), so the acceptance drives navigation and route-leave guards
 * instead of the retired create/edit dialogs.
 */
test.describe('organizer UX acceptance', () => {
  test.skip(!fullStack, 'requires E2E_FULL_STACK=1 from e2e/run-full-e2e.sh')

  test('anonymous landing renders organizer Markdown as real DOM after an admin edit', async ({ page, browser }) => {
    // 1. Anonymous first visit: the seeded intro must render as real block
    //    elements, not a flat text blob.
    await page.goto('/')
    // The landing document title is the single page-level heading.
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const main = page.getByRole('main')
    await expect(main.getByRole('link', { name: 'Browse boards' })).toBeVisible()
    await expect(main.getByRole('link', { name: 'Sign in' })).toBeVisible()
    // The landing page is not an auth redirect.
    await expect(page).toHaveURL(/\/$/)

    // 2. Admin edits the document through the real editor with preview.
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    await page.goto('/admin/site')
    const title = `Organizer Landing ${Date.now().toString(36)}`
    const intro = [
      '## Rendered heading',
      '',
      'Organizer **bold** text with a [relative link](/boards).',
      '',
      '<script>window.__actfbXss = true</script>',
      '',
      '<img src=x onerror="window.__actfbXss = true">',
    ].join('\n')
    await page.locator('#site-title').fill(title)
    // The introduction is raw Markdown (including the HTML-escaping payload), so
    // it is authored in the editor's Source mode. The visual editor parses
    // formatting; it does not accept Markdown syntax typed as plain text.
    await page.getByRole('button', { name: 'Source mode' }).click()
    await page.locator('#site-intro').fill(intro)

    // The editor no longer has Write/Preview tabs: the sanitised rendering is
    // asserted on the real published page below, in a fresh anonymous context,
    // which is the stronger check (no script, no inline handler, no execution).
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Saved.')).toBeVisible({ timeout: 15_000 })

    // 3. A fresh anonymous browser context reloads and sees the sanitised DOM.
    const anonContext = await browser.newContext()
    try {
      const anonPage = await anonContext.newPage()
      await anonPage.goto('/')
      await expect(anonPage.getByRole('heading', { level: 1, name: title })).toBeVisible()
      await expect(anonPage.getByRole('heading', { name: 'Rendered heading' })).toBeVisible()
      await expect(anonPage.locator('article strong')).toContainText('bold')
      await expect(anonPage.locator('article a[href="/boards"]')).toHaveCount(1)
      // Sanitizer contract: no script element and no inline handler survived,
      // and the injected code never executed.
      expect(await anonPage.locator('article script').count()).toBe(0)
      expect(await anonPage.locator('article [onerror]').count()).toBe(0)
      expect(await anonPage.evaluate(() => (window as unknown as { __actfbXss?: boolean }).__actfbXss ?? false)).toBe(false)
      // Persisted across a hard reload, not just client state.
      await anonPage.reload()
      await expect(anonPage.getByRole('heading', { name: 'Rendered heading' })).toBeVisible()
    } finally {
      await anonContext.close()
    }

    // 4. A non-admin cannot update the site document.
    const studentToken = await studentTokenFor(page)
    const forbidden = await page.request.patch(`${base}/api/v2/admin/site`, {
      headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
      data: JSON.stringify({ title: 'hijacked' }),
    })
    expect(forbidden.status()).toBe(403)
    const stillThere = await page.request.get(`${base}/api/v2/site`)
    expect(((await stillThere.json()) as { title: string }).title).toBe(title)
    expect(token).toBeTruthy()
  })

  test('global group membership picker searches the server beyond the first page', async ({ page }) => {
    await signIn(page, adminUser, adminPass)

    // 105 extra users so a client-side filter over one page cannot pass.
    const suffix = Date.now().toString(36)
    const target = `zz-marker-${suffix}`
    psql(`
      INSERT INTO users (username, email, password)
      SELECT 'bulk-${suffix}-' || i, 'bulk-${suffix}-' || i || '@actfb.test', 'x'
      FROM generate_series(1, 105) AS i;
      INSERT INTO users (username, email, password)
      VALUES ('${target}', '${target}@actfb.test', 'x');
    `)

    await page.goto('/admin/access-groups')
    const groupName = `Picker Group ${suffix}`
    await page.getByRole('button', { name: 'New group' }).click()
    const createDialog = page.getByRole('dialog')
    await createDialog.locator('#group-name').fill(groupName)
    await createDialog.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('row', { name: new RegExp(groupName) })).toBeVisible({ timeout: 15_000 })

    await page.getByRole('button', { name: `Members of ${groupName}` }).click()
    const membersDialog = page.getByRole('dialog')
    const search = membersDialog.getByRole('combobox')

    // Search by username beyond the first 100 users.
    await search.fill(target)
    await expect(membersDialog.getByRole('option', { name: new RegExp(target) })).toBeVisible({ timeout: 15_000 })
    await membersDialog.getByRole('option', { name: new RegExp(target) }).click()
    await expect(membersDialog.getByText(`${target}@actfb.test`)).toBeVisible({ timeout: 15_000 })

    // Search by exact email for a different user and add it.
    const byEmail = `bulk-${suffix}-7@actfb.test`
    await search.fill(byEmail)
    await expect(membersDialog.getByRole('option', { name: /bulk-/ })).toBeVisible({ timeout: 15_000 })
    await membersDialog.getByRole('option', { name: /bulk-/ }).first().click()
    await expect(membersDialog.locator('li').filter({ hasText: `bulk-${suffix}-7` })).toBeVisible({ timeout: 15_000 })

    // Remove one by identity, never by a typed UUID. Removal confirms in its
    // own dialog on top of the members dialog.
    await membersDialog.locator('li').filter({ hasText: target }).getByRole('button', { name: `Remove ${target}` }).click()
    const removeDialog = page.getByRole('dialog').filter({ hasText: 'Remove member' })
    await expect(removeDialog).toBeVisible({ timeout: 15_000 })
    await removeDialog.getByRole('button', { name: 'Remove member' }).click()
    await expect(membersDialog.locator('li').filter({ hasText: target })).toHaveCount(0, { timeout: 15_000 })

    await membersDialog.getByRole('button', { name: 'Done' }).click()
  })

  test('board access is one control: public browse, audience and invite stay private', async ({ page, browser }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)

    // The create page exposes exactly one three-option access control.
    await page.goto('/admin/boards/new')
    const radios = page.locator('input[name="board-access-mode"]')
    await expect(radios).toHaveCount(3)
    expect(await radios.evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value))).toEqual([
      'PUBLIC',
      'AUDIENCE',
      'INVITE',
    ])
    await expect(page.getByText('Visibility')).toHaveCount(0)
    await expect(page.getByText('Registration')).toHaveCount(0)

    // Create a PUBLIC board through the dedicated page.
    const publicName = `Public Board ${suffix}`
    await page.locator('#board-name').fill(publicName)
    await page.locator('#board-participation').selectOption('INDIVIDUAL')
    await page.getByRole('button', { name: 'Create board' }).click()
    // Saving navigates to the board's settings route on the real API result.
    await expect(page).toHaveURL(new RegExp(`/admin/boards/[0-9a-f-]{36}/settings`), { timeout: 15_000 })
    const publicUuid = page.url().split('/').filter(Boolean).at(-2) as string
    expect(publicUuid).toMatch(/^[0-9a-f-]{36}$/)

    // A board needs one enabled task module before PUBLISH.
    const module = await api(page, token, 'POST', `/api/v2/admin/boards/${publicUuid}/modules`, {
      name: 'Flag module', type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true,
    })
    await api(page, token, 'POST', `/api/v2/admin/boards/${publicUuid}/modules/${module.uuid as string}/tasks`, {
      title: 'Public flag', type: 'FLAG', category: 'web', description: 'public',
      points: 10, visible: true,
      submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
      acceptedAnswers: [`actfb{public_${suffix}}`],
      instance: { enabled: false },
    })
    await api(page, token, 'POST', `/api/v2/admin/boards/${publicUuid}/actions`, { action: 'PUBLISH' })

    // Private boards for the audience and invite modes.
    const group = await api(page, token, 'POST', '/api/v2/admin/access-groups', { name: `Audience Group ${suffix}` })
    const audienceBoard = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `audience-${suffix}`, name: `Audience Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PRIVATE', accessMode: 'AUDIENCE',
      accessGroupUuids: [group.uuid as string], rating: { visibility: 'PUBLIC' },
    })
    const inviteBoard = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `invite-${suffix}`, name: `Invite Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'INVITE_ONLY', visibility: 'PRIVATE', accessMode: 'INVITE',
      rating: { visibility: 'PUBLIC' },
    })
    expect(audienceBoard.accessMode).toBe('AUDIENCE')
    expect(inviteBoard.accessMode).toBe('INVITE')

    // Publish both private boards so a join attempt exercises the access gate
    // itself rather than the draft-state guard.
    for (const uuid of [audienceBoard.uuid as string, inviteBoard.uuid as string]) {
      await api(page, token, 'POST', `/api/v2/admin/boards/${uuid}/modules`, {
        name: 'Manual module', type: 'TASKS', allowedTaskTypes: ['MANUAL'], enabled: true,
      })
      await api(page, token, 'POST', `/api/v2/admin/boards/${uuid}/actions`, { action: 'PUBLISH' })
    }

    // Anonymous browsing: the public board is readable, private metadata 404s.
    const anonContext = await browser.newContext()
    try {
      const anon = await anonContext.newPage()
      await anon.goto('/boards')
      await expect(anon.getByText(publicName)).toBeVisible({ timeout: 15_000 })
      await expect(anon.getByText(`Audience Board ${suffix}`)).toHaveCount(0)
      await expect(anon.getByText(`Invite Board ${suffix}`)).toHaveCount(0)
      await anon.goto(`/boards/${publicUuid}`)
      await expect(anon.getByRole('heading', { level: 1, name: publicName })).toBeVisible()
      // Participation still needs a session: the anonymous board page keeps the
      // modules hidden and points at the sign-in flow.
      await expect(anon.getByText("Sign in to see this board's modules and submit answers.")).toBeVisible()
      await expect(anon.getByRole('button', { name: 'Join this board' })).toHaveCount(0)

      const anonDetail = await anon.request.get(`${base}/api/v2/boards/${audienceBoard.uuid as string}`)
      expect(anonDetail.status()).toBe(404)
      const anonInvite = await anon.request.get(`${base}/api/v2/boards/${inviteBoard.uuid as string}`)
      expect(anonInvite.status()).toBe(404)
    } finally {
      await anonContext.close()
    }

    // A signed-in student cannot join the audience board without the group.
    const studentContext = await browser.newContext()
    try {
      const student = await studentContext.newPage()
      await signIn(student, studentUser, studentPass)
      const studentToken = await freshToken(student)
      // Enrollment is code-only. A bare board UUID never enrolls, on any mode.
      const audienceCode = String(
        (await api(page, token, 'POST', `/api/v2/admin/boards/${audienceBoard.uuid as string}/join-code`, {})).code,
      )
      const inviteCode = String(
        (await api(page, token, 'POST', `/api/v2/admin/boards/${inviteBoard.uuid as string}/join-code`, {})).code,
      )
      const publicCode = String(
        (await api(page, token, 'POST', `/api/v2/admin/boards/${publicUuid}/join-code`, {})).code,
      )
      const bareAudience = await student.request.post(`${base}/api/v2/boards/${audienceBoard.uuid as string}/join`, {
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        data: '{}',
      })
      expect(bareAudience.status()).toBeGreaterThanOrEqual(400)
      const bareInvite = await student.request.post(`${base}/api/v2/boards/${inviteBoard.uuid as string}/join`, {
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        data: '{}',
      })
      expect(bareInvite.status()).toBeGreaterThanOrEqual(400)
      const barePublic = await student.request.post(`${base}/api/v2/boards/${publicUuid}/join`, {
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        data: '{}',
      })
      expect(barePublic.status()).toBeGreaterThanOrEqual(400)

      // A valid code never substitutes for the audience gate.
      const denied = await student.request.post(`${base}/api/v2/boards/${audienceBoard.uuid as string}/join`, {
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        data: JSON.stringify({ code: audienceCode }),
      })
      expect([403, 404]).toContain(denied.status())
      // The public board enrolls once the code is presented.
      const allowed = await student.request.post(`${base}/api/v2/boards/${publicUuid}/join`, {
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        data: JSON.stringify({ code: publicCode }),
      })
      expect(allowed.status()).toBe(200)
      void inviteCode
    } finally {
      await studentContext.close()
    }
  })

  test('module has one format and the task editor inherits it', async ({ page }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)
    const board = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `format-${suffix}`, name: `Format Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PUBLIC', accessMode: 'PUBLIC', rating: { visibility: 'PUBLIC' },
    })
    const boardUuid = board.uuid as string

    // Modules are created on their dedicated page, not in a dialog.
    await page.goto(`/admin/boards/${boardUuid}?section=content`)
    await page.getByRole('link', { name: 'Create module' }).first().click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}/modules/new`))
    const format = page.locator('#module-format')
    await expect(format).toBeVisible()
    expect(await format.locator('option').allTextContents()).toEqual([
      'Flag challenges',
      'Manual review',
      'Instance tasks',
      'Pentest',
      'Attack & Defense',
    ])
    // No second "allowed task types" checklist for new modules.
    await expect(page.getByText('Allowed task types')).toHaveCount(0)

    await page.locator('#module-name').fill('Flag module')
    await format.selectOption('FLAG')
    await page.getByRole('button', { name: 'Create module' }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}/modules/[0-9a-f-]{36}/edit`), { timeout: 15_000 })
    const moduleUuid = page.url().split('/').filter(Boolean).at(-2) as string
    expect(moduleUuid).toMatch(/^[0-9a-f-]{36}$/)

    // The new-task page inherits the module format: no task-type selector.
    await page.goto(`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/new`)
    await expect(page.getByRole('heading', { level: 1, name: /New task/ })).toBeVisible()
    await expect(page.locator('#task-type')).toHaveCount(0)
    await expect(page.locator('#task-choice')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeVisible()
    await page.getByRole('link', { name: 'Cancel' }).click()
  })

  test('draft FLAG task with Markdown publishes and accepts a real submission', async ({ page, browser }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)
    const board = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `draft-${suffix}`, name: `Draft Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PUBLIC', accessMode: 'PUBLIC', rating: { visibility: 'PUBLIC' },
    })
    const boardUuid = board.uuid as string
    const module = await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/modules`, {
      name: 'Flag module', type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true,
    })
    const moduleUuid = module.uuid as string
    const flag = `actfb{draft_${suffix}}`

    // Tasks are authored on their own page; answers live on the Submission tab.
    await page.goto(`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/new`)
    await page.locator('#task-title').fill('Markdown flag')
    await page.locator('#task-category').fill('web')
    // Source mode is the documented path for authoring raw Markdown; typing
    // `##`/`**` into the visual editor is plain text by design.
    await page.getByRole('button', { name: 'Source mode' }).click()
    await page.locator('#task-description').fill('## Mission brief\n\nFind the **flag** in the lab.')
    await page.getByRole('tab', { name: 'Submission' }).click()
    await page.locator('#task-answers').fill(flag)
    await page.getByRole('button', { name: 'Save draft' }).click()
    await expect(page).toHaveURL(new RegExp(`/tasks/[0-9a-f-]{36}/edit`), { timeout: 15_000 })
    const taskUuid = page.url().split('/').filter(Boolean).at(-2) as string
    expect(taskUuid).toMatch(/^[0-9a-f-]{36}$/)

    // The draft is not visible to participants until it is published.
    const tasks = await api(page, token, 'GET', `/api/v2/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks?limit=50`)
    const created = (tasks.items as Array<Record<string, unknown>>)[0]
    expect(created.visible).toBe(false)
    await api(page, token, 'PATCH', `/api/v2/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${taskUuid}`, {
      visible: true,
    })
    await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/actions`, { action: 'PUBLISH' })

    const studentContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    try {
      const student = await studentContext.newPage()
      await signIn(student, studentUser, studentPass)
      const studentToken = await freshToken(student)
      const studentJoinCode = String(
        (await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/join-code`, {})).code,
      )
      const joined = await student.request.post(`${base}/api/v2/boards/${boardUuid}/join`, {
        headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
        data: JSON.stringify({ code: studentJoinCode }),
      })
      expect(joined.status()).toBe(200)
      await student.goto(`/boards/${boardUuid}/modules/${moduleUuid}/tasks/${taskUuid}`)
      // The description renders as real sanitised DOM, not raw Markdown text.
      await expect(student.getByRole('heading', { name: 'Mission brief' })).toBeVisible()
      await expect(student.locator('article strong')).toContainText('flag')
      // The submission dock owns the flag input and the verdict.
      await student.getByLabel('Flag', { exact: true }).fill(flag)
      await student.getByRole('button', { name: 'Submit flag' }).click()
      await expect(student.locator('[data-slot="dock-verdict"]')).toContainText('Accepted', { timeout: 20_000 })
    } finally {
      await studentContext.close()
    }
  })

  test('every editor confirms before discarding unsaved work', async ({ page }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)
    const board = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `dirty-${suffix}`, name: `Dirty Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PUBLIC', accessMode: 'PUBLIC', rating: { visibility: 'PUBLIC' },
    })
    const boardUuid = board.uuid as string
    const module = await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/modules`, {
      name: 'Flag module', type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true,
    })
    const moduleUuid = module.uuid as string

    // Page editors guard route leaves, not dialog closes: a dirty form asks
    // first, keeps the value while editing continues, and leaves only after an
    // explicit discard.
    const keepEditing = (label: RegExp) =>
      page.getByRole('dialog').filter({ hasText: label }).getByRole('button', { name: 'Cancel' })
    const confirmDiscard = (label: RegExp) =>
      page.getByRole('dialog').filter({ hasText: label }).getByRole('button', { name: 'Discard changes' })

    // 1. Board editor: a dirty form survives "Cancel" and leaves on discard.
    await page.goto(`/admin/boards/${boardUuid}/settings`)
    await page.locator('#board-name').fill('Changed but unsaved')
    await page.getByRole('link', { name: 'Back to settings' }).first().click()
    await expect(page.getByRole('dialog').filter({ hasText: 'Discard board changes?' })).toBeVisible()
    await keepEditing(/Discard board changes\?/).click()
    await expect(page.locator('#board-name')).toHaveValue('Changed but unsaved')
    await page.getByRole('link', { name: 'Back to settings' }).first().click()
    await confirmDiscard(/Discard board changes\?/).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}\\?section=settings`), { timeout: 15_000 })
    await expect(page.locator('#board-name')).toHaveCount(0)

    // 2. Module editor: leaving with unsaved work is guarded too.
    await page.goto(`/admin/boards/${boardUuid}/modules/${moduleUuid}/edit`)
    await page.locator('#module-name').fill('Unsaved module')
    await page.getByRole('link', { name: 'Back to content' }).first().click()
    await expect(page.getByRole('dialog').filter({ hasText: 'Discard module changes?' })).toBeVisible()
    await confirmDiscard(/Discard module changes\?/).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}\\?section=content`), { timeout: 15_000 })
    await expect(page.locator('#module-name')).toHaveCount(0)

    // 3. Task editor: a typed answer must survive "Cancel" and vanish on discard.
    await page.goto(`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/new`)
    await page.locator('#task-title').fill('Unsaved task')
    await page.getByRole('tab', { name: 'Submission' }).click()
    await page.locator('#task-answers').fill('flag{never_lose_me}')
    await page.getByRole('link', { name: 'Back to content' }).first().click()
    await expect(page.getByRole('dialog').filter({ hasText: 'Discard task changes?' })).toBeVisible()
    await keepEditing(/Discard task changes\?/).click()
    await expect(page.locator('#task-answers')).toHaveValue('flag{never_lose_me}')
    await page.getByRole('link', { name: 'Back to content' }).first().click()
    await confirmDiscard(/Discard task changes\?/).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}\\?section=content`), { timeout: 15_000 })
    await expect(page.locator('#task-answers')).toHaveCount(0)
  })

  test('scoped pickers only offer eligible board subjects', async ({ page }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)

    // A user who exists but is NOT a participant of this board.
    const outsider = `outside-${suffix}`
    psql(`INSERT INTO users (username, email, password) VALUES ('${outsider}', '${outsider}@actfb.test', 'x')`)

    const board = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `scope-${suffix}`, name: `Scope Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PUBLIC', accessMode: 'PUBLIC', rating: { visibility: 'PUBLIC' },
    })
    const boardUuid = board.uuid as string
    // Only the admin (as a real participant) is eligible.
    const me = await api(page, token, 'GET', '/api/v2/me')
    await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/participants`, { userUuid: me.uuid })
    const audience = await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/audiences`, {
      name: `Audience ${suffix}`,
    })

    await page.goto(`/boards/${boardUuid}/staff`)
    await page.getByRole('tab', { name: 'Audiences' }).click()
    const audienceSection = page.locator('section[aria-labelledby="audiences-heading"]')
    await audienceSection.getByRole('button', { name: new RegExp(`Audience ${suffix}`) }).click()
    const picker = audienceSection.getByRole('combobox')

    // The outsider is invisible to the participant-scoped audience picker.
    await picker.fill(outsider)
    await expect(audienceSection.getByText('No matches.')).toBeVisible({ timeout: 15_000 })
    await expect(audienceSection.getByRole('option')).toHaveCount(0)

    // A real participant is offered and can be added.
    await picker.fill(adminUser)
    await expect(audienceSection.getByRole('option', { name: new RegExp(adminUser) })).toBeVisible({ timeout: 15_000 })
    await audienceSection.getByRole('option', { name: new RegExp(adminUser) }).click()
    // The roster must show the username, never a bare identifier.
    await expect(audienceSection.getByText(adminUser, { exact: false }).first()).toBeVisible({ timeout: 15_000 })
    await expect(audienceSection.getByText('No members', { exact: true })).toHaveCount(0)
    expect(audience.uuid).toBeTruthy()

    // The participant add flow still uses the directory scope, so it can find
    // the outsider and add them.
    await page.goto(`/boards/${boardUuid}/staff`)
    await page.getByRole('tab', { name: 'Participants' }).click()
    const participantsSection = page.locator('section[aria-labelledby="participants-heading"]')
    const participantPicker = participantsSection.getByRole('combobox')
    await participantPicker.fill(outsider)
    await expect(participantsSection.getByRole('option', { name: new RegExp(outsider) })).toBeVisible({ timeout: 15_000 })
    await participantsSection.getByRole('option', { name: new RegExp(outsider) }).click()
    await expect(participantsSection.getByRole('cell', { name: new RegExp(outsider) })).toBeVisible({ timeout: 15_000 })
  })

  test('legacy invite-only boards keep their invite affordances', async ({ page, browser }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)
    const adminRow = psql(`SELECT id::text FROM users WHERE username='${adminUser.replace(/'/g, "''")}' LIMIT 1`).trim()

    // Two legacy combinations that still require a code. Both are seeded
    // directly: the canonical create path refuses to build them.
    const publicInvite = randomUUID()
    const privateInviteWithGroup = randomUUID()
    const group = await api(page, token, 'POST', '/api/v2/admin/access-groups', { name: `Legacy Invite Gate ${suffix}` })
    psql(`
      INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, rating_visibility, created_by)
      VALUES ('${publicInvite}','legacy-public-invite-${suffix}','Legacy Public Invite ${suffix}','INDIVIDUAL','INVITE_ONLY','PUBLIC','ACTIVE','PUBLIC','${adminRow}');
      INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, rating_visibility, created_by)
      VALUES ('${privateInviteWithGroup}','legacy-private-invite-${suffix}','Legacy Private Invite ${suffix}','INDIVIDUAL','INVITE_ONLY','PRIVATE','ACTIVE','PUBLIC','${adminRow}');
      INSERT INTO board_access_groups (board_id, group_id) VALUES ('${privateInviteWithGroup}','${group.uuid as string}');
    `)

    // An ordinary OPEN board still needs a code to join (discovery is free,
    // enrollment is not), so it uses the same single prompt.
    const openBoard = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `open-${suffix}`, name: `Open Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PUBLIC', accessMode: 'PUBLIC', rating: { visibility: 'PUBLIC' },
    })
    await api(page, token, 'POST', `/api/v2/admin/boards/${openBoard.uuid as string}/modules`, {
      name: 'Open module', type: 'TASKS', allowedTaskTypes: ['FLAG'], enabled: true,
    })
    await api(page, token, 'POST', `/api/v2/admin/boards/${openBoard.uuid as string}/actions`, { action: 'PUBLISH' })

    // Every unjoined participant now sees the same single code prompt, on every
    // registration mode. No UUID, link or second field is offered.
    const studentContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
    try {
      const student = await studentContext.newPage()
      await signIn(student, studentUser, studentPass)
      await student.goto(`/boards/${publicInvite}`)
      await expect(student.getByRole('button', { name: 'Join this board' })).toBeVisible({ timeout: 15_000 })
      await student.goto(`/boards/${openBoard.uuid as string}`)
      await expect(student.getByRole('button', { name: 'Join this board' })).toBeVisible({ timeout: 15_000 })
      await student.getByRole('button', { name: 'Join this board' }).click()
      await expect(student.locator('#join-board-code')).toBeVisible()
      await expect(student.locator('#join-board-uuid')).toHaveCount(0)
      await expect(student.locator('#board-detail-invite')).toHaveCount(0)
    } finally {
      await studentContext.close()
    }

    // Staff who are not joined on the legacy PRIVATE+INVITE_ONLY+groups board
    // still get the code prompt, plus the legacy reveal/rotate controls.
    await page.goto(`/boards/${privateInviteWithGroup}`)
    await expect(page.getByRole('button', { name: 'Join this board' })).toBeVisible({ timeout: 15_000 })
    // The settings section explains the non-canonical access combination.
    await page.goto(`/admin/boards/${privateInviteWithGroup}?section=settings`)
    await expect(page.getByRole('alert').filter({ hasText: 'Custom access rules' })).toBeVisible({ timeout: 15_000 })
    // The legacy credential affordances live behind their own disclosure in the
    // access section, a compatibility view for boards created before join codes.
    await page.goto(`/admin/boards/${privateInviteWithGroup}?section=access`)
    await page.getByRole('button', { name: /Legacy invite code/ }).click()
    await expect(page.getByRole('button', { name: 'Reveal legacy code' })).toBeVisible({ timeout: 15_000 })
  })

  test('legacy board saves metadata without touching its access gate', async ({ page }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)

    const group = await api(page, token, 'POST', '/api/v2/admin/access-groups', { name: `Legacy Gate ${suffix}` })
    // Seed the pre-existing hybrid combination directly: PRIVATE + INVITE_ONLY +
    // a group gate. The canonical create path refuses to build this.
    const boardUuid = randomUUID()
    const adminRow = psql(`SELECT id::text FROM users WHERE username='${adminUser.replace(/'/g, "''")}' LIMIT 1`).trim()
    psql(`
      INSERT INTO boards (id, slug, name, participation_mode, registration_mode, visibility, status, rating_visibility, created_by)
      VALUES ('${boardUuid}','legacy-${suffix}','Legacy Board ${suffix}','INDIVIDUAL','INVITE_ONLY','PRIVATE','DRAFT','PUBLIC','${adminRow}');
      INSERT INTO board_access_groups (board_id, group_id) VALUES ('${boardUuid}','${group.uuid as string}');
    `)

    await page.goto(`/admin/boards/${boardUuid}?section=settings`)
    // The canonical mode is LEGACY, and the page explains it in an alert.
    await expect(page.getByRole('alert').filter({ hasText: 'Custom access rules' })).toBeVisible({ timeout: 15_000 })
    await page.getByRole('link', { name: 'Edit board' }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}/settings`))
    // None of the three modes is preselected, so nothing is auto-converted.
    const radios = page.locator('input[name="board-access-mode"]')
    await expect(radios).toHaveCount(3)
    expect(await radios.evaluateAll((nodes) => nodes.every((node) => !(node as HTMLInputElement).checked))).toBe(true)
    await expect(page.getByText(/legacy access combination/i)).toBeVisible()

    // A name-only save must succeed and must not drop the group gate.
    const renamed = `Legacy Board Renamed ${suffix}`
    await page.locator('#board-name').fill(renamed)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Changes saved')).toBeVisible({ timeout: 15_000 })
    // The settings page reloads the board on navigation: the new name is the
    // page heading there.
    await page.getByRole('link', { name: 'Back to settings' }).click()
    await expect(page).toHaveURL(new RegExp(`/admin/boards/${boardUuid}\\?section=settings`), { timeout: 15_000 })
    await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible({ timeout: 15_000 })

    const reloaded = await api(page, token, 'GET', `/api/v2/admin/boards/${boardUuid}`)
    expect(reloaded.accessMode).toBe('LEGACY')
    expect(reloaded.accessGroupUuids).toEqual([group.uuid])
  })

  test('typed instance parameters bind a real task from the published manifest', async ({ page }) => {
    const dockerSocket = process.env.E2E_DOCKER_SOCKET || ''
    const imageRef = process.env.E2E_DOCKER_IMAGE_REF || ''
    test.skip(!dockerSocket || !imageRef, 'typed parameter binding needs the Docker integration fixture')

    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)

    const integration = await api(page, token, 'POST', '/api/v2/admin/integrations', {
      type: 'DOCKER', kind: 'CONTAINER', driver: 'docker',
      name: `E2E Params Docker ${suffix}`,
      settings: {
        socket: dockerSocket,
        registryAllowlist: ['nginx'],
        dedicatedNode: `e2e-params-${suffix}`,
        dedicatedNodeVerified: true,
        pidsLimit: 128,
        network: { kind: 'network' },
      },
    })
    const integrationUuid = integration.uuid as string

    const board = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `typed-${suffix}`, name: `Typed Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PUBLIC', accessMode: 'PUBLIC', rating: { visibility: 'PUBLIC' },
    })
    const boardUuid = board.uuid as string
    const module = await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/modules`, {
      name: 'Typed instance module', type: 'TASKS', allowedTaskTypes: ['INSTANCE'], enabled: true,
    })
    const moduleUuid = module.uuid as string

    // A template whose manifest declares a string, an int, a bool, a choice and
    // a required secret with a default that must never be disclosed. The nginx
    // config renders the non-secret `marker` parameter, so a real instance
    // proves the value travelled end to end.
    const nginxConfig = 'server {\n  listen 8080;\n  root /usr/share/nginx/html;\n  location /marker { default_type text/plain; return 200 "{{ .marker }}"; }\n}\n'
    const manifest = `apiVersion: actfb.dev/v1alpha1
kind: DeploymentTemplate
metadata:
  name: E2E Typed
  slug: typed-${suffix}
  description: Typed parameter acceptance
parameters:
  - key: marker
    label: Marker
    type: string
    required: true
    default: default-marker
  - key: replicas
    label: Replicas
    type: int
    required: true
    default: "1"
  - key: tls
    label: TLS
    type: bool
    required: false
    default: "false"
  - key: size
    label: Size
    type: choice
    options: [small, large]
    required: true
  - key: flag
    label: Flag
    type: string
    required: true
    secret: true
nodes:
  - key: web
    name: Web
    kind: CONTAINER
    source:
      type: OCI_IMAGE
      ref: ${imageRef}
    resources:
      cpuMillicores: 200
      memoryMiB: 64
      diskMiB: 64
    endpoints:
      - key: web
        protocol: http
        targetPort: 8080
        exposure: PUBLIC
    files:
      - source: nginx.conf
        target: /etc/nginx/conf.d/default.conf
    driverOptions:
      docker:
        readOnlyRootFilesystem: true
        user: "101:101"
        userNumeric: true
        entrypoint: ["nginx"]
        cmd: ["-g", "daemon off;"]
        tmpfs:
          /tmp: 8
          /var/cache/nginx: 16
          /var/run: 8
lifecycle:
  reset: RECREATE
`
    const template = await api(page, token, 'POST', '/api/v2/admin/deployment-templates', {
      manifestYaml: manifest,
      files: [{ path: 'nginx.conf', contentBase64: Buffer.from(nginxConfig).toString('base64') }],
    })
    const templateUuid = template.uuid as string
    const published = await api(page, token, 'POST', `/api/v2/admin/deployment-templates/${templateUuid}/publish`, {
      versionNote: 'Typed parameter browser acceptance',
    })
    const versionUuid = published.uuid as string
    await api(page, token, 'POST', `/api/v2/admin/deployment-templates/${templateUuid}/allowlist`, {
      templateVersionUuid: versionUuid,
      boardUuid,
      moduleUuid,
      targets: [{ integrationUuid, kind: 'CONTAINER' }],
    })

    // The approved-version projection exposes the typed definitions and never a
    // secret default.
    const approved = await api(page, token, 'GET', `/api/v2/boards/${boardUuid}/modules/${moduleUuid}/instance-templates`)
    const approvedItem = (approved.items as Array<Record<string, unknown>>)[0]
    const declared = approvedItem.parameters as Array<Record<string, unknown>>
    expect(declared.map((item) => item.key)).toEqual(['marker', 'replicas', 'tls', 'size', 'flag'])
    const secretField = declared.find((item) => item.key === 'flag')!
    expect(secretField.secret).toBe(true)
    // A secret parameter never exposes a default value to the picker.
    expect(secretField.default ?? '').toBe('')

    // Create the task through the real UI: the Runtime tab owns the typed form.
    await page.goto(`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/new`)
    await page.locator('#task-title').fill('Typed instance task')
    await page.locator('#task-category').fill('web')
    await page.getByRole('tab', { name: 'Runtime' }).click()
    await page.locator('#task-instance-approved').selectOption(`${templateUuid}:1`)
    await expect(page.locator('#param-marker')).toBeVisible({ timeout: 20_000 })
    await expect(page.locator('#param-replicas')).toHaveAttribute('type', 'number')
    await expect(page.locator('#param-size')).toHaveValue('')
    await expect(page.locator('#secret-flag')).toHaveAttribute('type', 'password')
    // Raw JSON textareas and a UUID box are gone.
    await expect(page.locator('#task-instance-parameters')).toHaveCount(0)
    await expect(page.locator('#task-instance-template')).toHaveCount(0)

    await page.locator('#param-marker').fill('marker-value')
    await page.locator('#param-replicas').fill('2')
    await page.locator('#param-size').selectOption('large')
    await page.locator('#secret-flag').fill('actfb{typed-secret}')
    await page.getByRole('button', { name: 'Save draft' }).click()
    await expect(page).toHaveURL(new RegExp(`/tasks/[0-9a-f-]{36}/edit`), { timeout: 30_000 })
    const taskUuid = page.url().split('/').filter(Boolean).at(-2) as string
    expect(taskUuid).toMatch(/^[0-9a-f-]{36}$/)

    // The server persisted the public values and sealed the secret.
    const tasks = await api(page, token, 'GET', `/api/v2/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks?limit=50`)
    const created = (tasks.items as Array<Record<string, unknown>>)[0]
    expect(JSON.stringify(created)).not.toContain('actfb{typed-secret}')
    const persisted = psql(
      `SELECT parameters::text || '|' || COALESCE(octet_length(secret_parameters_ciphertext), 0)::text ` +
        `FROM deployment_bindings WHERE board_id='${boardUuid}' AND task_id='${created.uuid as string}'`,
    ).trim()
    expect(persisted).toContain('marker-value')
    expect(persisted).toContain('large')
    expect(persisted).not.toContain('actfb{typed-secret}')
    const ciphertextBytes = Number(persisted.split('|').pop())
    expect(ciphertextBytes).toBeGreaterThan(0)

    // The secret is never returned on an edit read either.
    const taskDetail = await api(page, token, 'GET',
      `/api/v2/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/${created.uuid as string}`)
    expect(JSON.stringify(taskDetail)).not.toContain('actfb{typed-secret}')
  })

  test('instance task editor offers typed template parameters, not raw JSON', async ({ page }) => {
    await signIn(page, adminUser, adminPass)
    const token = await freshToken(page)
    const suffix = Date.now().toString(36)
    const board = await api(page, token, 'POST', '/api/v2/admin/boards', {
      slug: `params-${suffix}`, name: `Params Board ${suffix}`, participationMode: 'INDIVIDUAL',
      registrationMode: 'OPEN', visibility: 'PUBLIC', accessMode: 'PUBLIC', rating: { visibility: 'PUBLIC' },
    })
    const boardUuid = board.uuid as string
    const module = await api(page, token, 'POST', `/api/v2/admin/boards/${boardUuid}/modules`, {
      name: 'Instance module', type: 'TASKS', allowedTaskTypes: ['INSTANCE'], enabled: true,
    })
    const moduleUuid = module.uuid as string

    await page.goto(`/admin/boards/${boardUuid}/modules/${moduleUuid}/tasks/new`)
    await page.getByRole('tab', { name: 'Runtime' }).click()
    // No approved template yet: the empty state is actionable, never silent.
    await expect(page.getByText('No approved template version is available for this module.')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('link', { name: 'Open deployment templates' })).toBeVisible()
    // Raw JSON textareas and a UUID box are gone.
    await expect(page.locator('#task-instance-parameters')).toHaveCount(0)
    await expect(page.locator('#task-instance-template')).toHaveCount(0)
    expect(moduleUuid).toBeTruthy()
    await page.getByRole('link', { name: 'Cancel' }).click()
  })
})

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

async function freshToken(page: Page): Promise<string> {
  const response = await page.request.post(`${base}/api/v2/auth/refresh`, {
    headers: { Origin: base },
  })
  expect(response.ok()).toBeTruthy()
  return ((await response.json()) as { accessToken: string }).accessToken
}

async function studentTokenFor(page: Page): Promise<string> {
  const response = await page.request.post(`${base}/api/v2/auth/login`, {
    headers: { Origin: base, 'Content-Type': 'application/json' },
    data: JSON.stringify({ username: studentUser, password: studentPass }),
  })
  expect(response.ok()).toBeTruthy()
  return ((await response.json()) as { accessToken: string }).accessToken
}

async function api(page: Page, token: string, method: string, path: string, data?: unknown): Promise<Record<string, unknown>> {
  const response = await page.request.fetch(`${base}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.ok()) {
    throw new Error(`${method} ${path} -> ${response.status()} ${await response.text()}`)
  }
  if (response.status() === 204) return {}
  return (await response.json()) as Record<string, unknown>
}

function psql(sql: string): string {
  return execFileSync(
    'docker',
    ['exec', '-i', pgContainer, 'psql', '-U', pgUser, '-d', pgDatabase, '-v', 'ON_ERROR_STOP=1', '-tAc', sql],
    { encoding: 'utf8' },
  )
}
