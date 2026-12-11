import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { setTimeout as delay } from 'node:timers/promises'

/** Test backoff for a confirmed 429 only, never for an uncertain write. */
export function rateLimitDelay(after: string | null | undefined): number {
  const value = after?.trim() ?? ''
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(delay) ? Math.max(1000, delay) : 61_000
}

export async function loginRequest(request: APIRequestContext, url: string, data: unknown) {
  let response = await request.post(url, { data })
  if (response.status() === 429) {
    await delay(rateLimitDelay(response.headers()['retry-after']))
    response = await request.post(url, { data })
  }
  return response
}

export async function signInWithCooldown(page: Page, username: string, password: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = page.waitForResponse((response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/auth/login'),
    )
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    const result = await response
    if (result.status() === 429 && attempt === 0) {
      await page.waitForTimeout(rateLimitDelay(result.headers()['retry-after']))
      continue
    }
    await expect(page).toHaveURL(/\/boards$/)
    return
  }
}
