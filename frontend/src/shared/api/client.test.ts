import { beforeEach, describe, expect, it, vi } from 'vitest'

const base = '/api/v2'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function tokenResponse(token = 'access-token-value-123456'): Response {
  return jsonResponse({ accessToken: token, tokenType: 'Bearer', expiresIn: 900 })
}

async function loadClient() {
  vi.resetModules()
  return import('@/shared/api/client')
}

beforeEach(() => {
  vi.unstubAllGlobals()
})

describe('api client token handling', () => {
  it('does not silently refresh into another tab account after explicit session invalidation', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.clearAccessToken()
    await expect(client.apiRequest('/private-board')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('does not resurrect a session from an in-flight refresh after logout', async () => {
    let finish!: (value: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { finish = resolve })))
    const client = await loadClient()
    const pending = client.refreshAccessToken()
    await vi.waitFor(() => expect(finish).toBeDefined())
    client.clearAccessToken()
    finish(tokenResponse('prior-account-token'))
    await pending
    expect(client.getAccessToken()).toBeNull()
  })

  it('never retries a prior-account keyed write after the identity changes', async () => {
    let finish!: (value: Response) => void
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve }))
      .mockResolvedValue(tokenResponse('account-b'))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.setAccessToken('account-a')
    const pending = client.apiRequest('/submissions', {
      method: 'POST', body: { text: 'private' }, headers: { 'Idempotency-Key': '12345678-1234-4234-8234-123456789012' },
    })
    client.setAccessToken('account-b')
    finish(new Response(null, { status: 401 }))
    await expect(pending).rejects.toMatchObject({ status: 401, requiresUserAction: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('keeps the access token out of browser storage', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)

    const client = await loadClient()
    client.setAccessToken('access-token-value-123456')
    await client.apiRequest('/boards')

    expect(setItem).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0]
    expect(init.credentials).toBe('include')
    expect(init.headers.Authorization).toBe('Bearer access-token-value-123456')
    setItem.mockRestore()
  })

  it('refreshes once after a 401 and retries the request with the new token', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(tokenResponse('fresh-token-value-123456'))
      .mockResolvedValueOnce(jsonResponse({ items: [] }))
    vi.stubGlobal('fetch', fetchMock)

    const client = await loadClient()
    const result = await client.apiRequest<{ items: unknown[] }>('/boards')

    expect(result).toEqual({ items: [] })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1][0]).toBe(`${base}/auth/refresh`)
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe('Bearer fresh-token-value-123456')
  })

  it('shares one refresh between concurrent 401 responses', async () => {
    let refreshCount = 0
    const fetchMock = vi.fn(async (input: string) => {
      if (input.endsWith('/auth/refresh')) {
        refreshCount += 1
        return tokenResponse('shared-refresh-token-123')
      }
      const auth = String(input)
      const call = fetchMock.mock.calls.filter(([url]) => String(url) === auth).length
      if (auth.endsWith('/boards') && call <= 2) return new Response(null, { status: 401 })
      return jsonResponse({ url: auth })
    })
    vi.stubGlobal('fetch', fetchMock)

    const client = await loadClient()
    await Promise.all([client.apiRequest('/boards'), client.apiRequest('/boards')])

    expect(refreshCount).toBe(1)
  })

  it('clears the session when refresh is rejected', async () => {
    const lost = vi.fn()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: 'REFRESH_TOKEN_INVALID',
        message: 'Invalid refresh token',
        traceId: 't',
        timestamp: '2026-01-01T00:00:00Z',
        path: '/api/v2/boards',
      }), { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    const client = await loadClient()
    client.setAccessToken('stale-token-value-123456')
    client.onAuthLost(lost)

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({
      status: 401,
      code: 'REFRESH_TOKEN_INVALID',
    })
    expect(lost).toHaveBeenCalledTimes(1)
    expect(client.getAccessToken()).toBeNull()
  })

  it('clears the session when the retried request also returns 401', async () => {
    const lost = vi.fn()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(tokenResponse('fresh-but-rejected-123'))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        code: 'UNAUTHORIZED',
        message: 'Authentication required or credentials invalid',
        traceId: 'trace-2',
        timestamp: '2026-01-01T00:00:00Z',
        path: '/api/v2/boards',
      }), { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    const client = await loadClient()
    client.onAuthLost(lost)

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({ status: 401 })
    expect(lost).toHaveBeenCalledTimes(1)
    expect(client.getAccessToken()).toBeNull()
  })

  it('passes Idempotency-Key through without altering it', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ status: 'REJECTED' }))
    vi.stubGlobal('fetch', fetchMock)

    const client = await loadClient()
    await client.apiRequest('/boards/b/modules/m/tasks/t/submissions', {
      method: 'POST',
      body: { text: 'flag' },
      headers: { 'Idempotency-Key': 'fixed-key-for-retry-1234' },
    })

    expect(fetchMock.mock.calls[0][1].headers['Idempotency-Key']).toBe('fixed-key-for-retry-1234')
  })
})
describe('apiRequest empty-body handling', () => {
  it('treats a 201 with no body as success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 201 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.setAccessToken('access-token-value-123456')
    await expect(
      client.apiPost<void>('/admin/access-groups/x/members', { userUuid: 'y' }),
    ).resolves.toBeUndefined()
  })
})

describe('api client failure normalization', () => {
  it('parses Retry-After seconds into the ApiError', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          code: 'RATE_LIMITED',
          message: 'Too many requests',
          traceId: 'trace-rate',
          timestamp: '2026-12-01T10:00:00Z',
          path: '/api/v2/boards',
        }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '45' } },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 45,
    })
  })

  it('accepts a Retry-After HTTP-date and ignores an invalid header', async () => {
    const at = new Date(Date.now() + 90_000).toUTCString()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'RATE_LIMITED', message: '', traceId: '', timestamp: '', path: '' }), {
          status: 429,
          headers: { 'Retry-After': at },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'RATE_LIMITED', message: '', traceId: '', timestamp: '', path: '' }), {
          status: 429,
          headers: { 'Retry-After': 'soon' },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    const dated = await client.apiRequest('/boards').catch((error: unknown) => error)
    expect((dated as { retryAfterSeconds: number | null }).retryAfterSeconds).toBeGreaterThanOrEqual(85)

    const invalid = await client.apiRequest('/boards').catch((error: unknown) => error)
    expect((invalid as { retryAfterSeconds: number | null }).retryAfterSeconds).toBeNull()
  })

  it('reports a malformed success body as a typed failure, not a raw SyntaxError', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{"items": [', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    const error = await client.apiRequest('/boards').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ name: 'MalformedResponseError' })
    expect((error as Error).message).not.toContain('{"items"')
  })

  it('keeps a malformed error body from leaking the response text', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('upstream said: pq: SELECT * FROM secrets', {
        status: 500,
        statusText: 'Internal Server Error',
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    const error = await client.apiRequest('/boards').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ name: 'ApiError', status: 500 })
    expect((error as Error).message).not.toContain('SELECT')
    expect((error as Error).message).not.toContain('upstream said')
  })

  it('rethrows a caller abort untouched instead of reporting a network error', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const fetchMock = vi.fn().mockRejectedValue(abort)
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(client.apiRequest('/boards')).rejects.toBe(abort)
  })

  it('maps a timeout abort to a typed TimeoutError with an unknown outcome', async () => {
    const timeout = Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' })
    const fetchMock = vi.fn().mockRejectedValue(timeout)
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    const error = await client.apiRequest('/boards').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ name: 'TimeoutError' })
  })

  it('turns an unrelated transport throw into NetworkError', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({ name: 'NetworkError' })
  })

  it('types a success body dropped after the headers as NetworkError', async () => {
    // A 2xx whose body read fails (connection lost after headers) must not
    // surface as a raw TypeError: the outcome is unknown, so callers can
    // safely retry a keyed write instead of treating the mutation as failed.
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      text: vi.fn().mockRejectedValue(new TypeError('network error')),
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({ name: 'NetworkError' })
  })

  it('treats a dropped refresh body as transient, not an authorization answer', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: new Headers(),
      text: vi.fn().mockRejectedValue(new TypeError('network error')),
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(client.refreshAccessToken()).rejects.toMatchObject({ name: 'NetworkError' })
  })

  it('never returns a raw malformed success payload to the caller', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('not json', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({ name: 'MalformedResponseError' })
  })
})

describe('api client 401 replay policy', () => {
  function unauthorized(): Response {
    return new Response(
      JSON.stringify({
        code: 'UNAUTHORIZED',
        message: 'Authentication required or credentials invalid',
        traceId: 'trace-auth',
        timestamp: '2026-12-01T10:00:00Z',
        path: '/api/v2/x',
      }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    )
  }

  it('replays a safe read exactly once after a single refresh', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(jsonResponse({ items: [] }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(client.apiRequest('/boards')).resolves.toEqual({ items: [] })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[1][0]).toBe(`${base}/auth/refresh`)
  })

  it('does not replay a non-idempotent write after reauthentication', async () => {
    const lost = vi.fn()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(tokenResponse())
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.onAuthLost(lost)

    const error = await client
      .apiRequest('/admin/boards/b', { method: 'POST', body: { name: 'x' } })
      .catch((caught: unknown) => caught)

    // Exactly the original request plus one refresh; the write is not replayed.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe(`${base}/auth/refresh`)
    expect(error).toMatchObject({ name: 'ApiError', status: 401, requiresUserAction: true })
    // The renewed session is valid, so this is not a session loss.
    expect(lost).not.toHaveBeenCalled()
  })

  it('replays a write that carries the documented Idempotency-Key', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(jsonResponse({ status: 'ACCEPTED' }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(
      client.apiRequest('/boards/b/modules/m/tasks/t/submissions', {
        method: 'POST',
        body: { text: 'flag' },
        headers: { 'Idempotency-Key': 'fixed-key-for-retry-1234' },
      }),
    ).resolves.toEqual({ status: 'ACCEPTED' })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[2][1].headers['Idempotency-Key']).toBe('fixed-key-for-retry-1234')
  })

  it('never refreshes a request that is not authenticated', async () => {
    const fetchMock = vi.fn().mockResolvedValue(unauthorized())
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()

    await expect(
      client.apiRequest('/auth/login', { method: 'POST', body: {}, auth: false }),
    ).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops after one eligible retry and reports terminal failure once', async () => {
    const lost = vi.fn()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(tokenResponse('fresh-token-123456'))
      .mockResolvedValueOnce(unauthorized())
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.onAuthLost(lost)

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(lost).toHaveBeenCalledTimes(1)
    expect(client.getAccessToken()).toBeNull()
  })

  it('notifies session loss once even when concurrent requests shared the failed refresh', async () => {
    const lost = vi.fn()
    const fetchMock = vi.fn(async (input: string) => {
      if (String(input).endsWith('/auth/refresh')) {
        return new Response(
          JSON.stringify({
            code: 'REFRESH_TOKEN_INVALID',
            message: 'Invalid refresh token',
            traceId: 'trace-refresh',
            timestamp: '2026-12-01T10:00:00Z',
            path: '/api/v2/auth/refresh',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return unauthorized()
    })
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.onAuthLost(lost)

    const results = await Promise.allSettled([
      client.apiRequest('/boards'),
      client.apiRequest('/modules'),
    ])
    expect(results.every((result) => result.status === 'rejected')).toBe(true)
    expect(lost).toHaveBeenCalledTimes(1)
  })

  it('surfaces a malformed refresh response as terminal instead of an unusable token', async () => {
    const lost = vi.fn()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(new Response('{"accessToken":', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.onAuthLost(lost)

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({
      name: 'MalformedResponseError',
    })
    expect(lost).toHaveBeenCalledTimes(1)
    expect(client.getAccessToken()).toBeNull()
  })
})

describe('api client timeout during reauthentication', () => {
  it('stops after a timed-out refresh without replaying or ending the session', async () => {
    const lost = vi.fn()
    const timeout = Object.assign(new Error('The operation timed out.'), { name: 'TimeoutError' })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'UNAUTHORIZED', message: '', traceId: '', timestamp: '', path: '' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockRejectedValueOnce(timeout)
    vi.stubGlobal('fetch', fetchMock)
    const client = await loadClient()
    client.setAccessToken('stale-token-value-123456')
    client.onAuthLost(lost)

    await expect(client.apiRequest('/boards')).rejects.toMatchObject({ name: 'TimeoutError' })
    // Original request + one refresh attempt; no second request and no loop.
    expect(fetchMock).toHaveBeenCalledTimes(2)
    // A timeout is not proof the session ended, so nothing is signed out.
    expect(lost).not.toHaveBeenCalled()
    expect(client.getAccessToken()).toBe('stale-token-value-123456')
  })
})
