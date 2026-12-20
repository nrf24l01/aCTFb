// Minimal admin API client for the aCTFb backend. Handles login (or fixed
// token), 401 re-login, and automatic Idempotency-Key for mutating calls.
export interface ActfbClientOptions {
  base: string
  token?: string
  username?: string
  password?: string
}

export interface ApiResult {
  status: number
  body: any
  text: string
}

export class ActfbApiError extends Error {
  constructor(
    public status: number,
    public path: string,
    public bodyText: string,
  ) {
    super(`${path}: HTTP ${status} ${bodyText.slice(0, 300)}`)
    this.name = "ActfbApiError"
  }
}

export class ActfbClient {
  private tokenValue: string | null
  private base: string

  constructor(private options: ActfbClientOptions) {
    this.base = options.base.replace(/\/+$/, "")
    this.tokenValue = options.token ?? null
  }

  private async login(): Promise<string> {
    if (!this.options.username || !this.options.password) {
      throw new Error(
        "no aCTFb credentials: set ACTFB_TOKEN, or ACTFB_USERNAME + ACTFB_PASSWORD",
      )
    }
    const response = await fetch(`${this.base}/api/v2/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: this.options.username,
        password: this.options.password,
      }),
    })
    if (!response.ok) {
      throw new Error(
        `login failed: HTTP ${response.status} ${await response.text()}`,
      )
    }
    const body = (await response.json()) as { accessToken: string }
    if (!body.accessToken) throw new Error("login response had no accessToken")
    return body.accessToken
  }

  private async bearer(): Promise<string> {
    if (this.tokenValue) return this.tokenValue
    this.tokenValue = await this.login()
    return this.tokenValue
  }

  async request(
    method: string,
    path: string,
    payload?: unknown,
    retry = true,
  ): Promise<ApiResult> {
    const headers: Record<string, string> = { Accept: "application/json" }
    if (payload !== undefined) headers["Content-Type"] = "application/json"
    headers["Authorization"] = `Bearer ${await this.bearer()}`
    if (method !== "GET") {
      headers["Idempotency-Key"] = `mcp-${crypto.randomUUID()}`
    }
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
    })
    if (response.status === 401 && retry && !this.options.token) {
      this.tokenValue = null
      return this.request(method, path, payload, false)
    }
    const text = await response.text()
    let body: any = text
    try {
      body = JSON.parse(text)
    } catch {
      /* plain text body */
    }
    return { status: response.status, body, text }
  }

  async require(
    method: string,
    path: string,
    want: number,
    payload?: unknown,
  ): Promise<ApiResult> {
    const result = await this.request(method, path, payload)
    if (result.status !== want) {
      throw new ActfbApiError(result.status, path, result.text)
    }
    return result
  }

  async me(): Promise<any> {
    const result = await this.require("GET", "/api/v2/me", 200)
    return result.body
  }

  async joinBoardAsAdmin(board: string): Promise<void> {
    const me = await this.me()
    await this.require("POST", `/api/v2/admin/boards/${board}/participants`, 201, {
      userUuid: me.uuid,
    })
  }
}
