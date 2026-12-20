# Model API Tokens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admin-created API tokens with per-token permission grants (core catalog, scope-narrowed, live-revocable) that authenticate as the holder user for AI-agent access (MCP), plus a unified MCP task-creation tool for all four task types.

**Architecture:** New `api_tokens` table (migration 039) + a storage-only `internal/authtokens` package; `users.Service.AuthenticateAccessToken` detects the `actfb_` prefix and authenticates via the token store; `authorization.AuthorizerService` intersects the holder's live decision with the token's grants on every decision (token row read live, same doctrine as roles). Admin CRUD + permission catalog live in `internal/access` (which already imports `authorization`, avoiding an import cycle with `users`).

**Tech Stack:** Go 1.x Echo backend, pgx, goose migrations, go-swagger v0.36.7 (pinned), Vue 3 + shadcn-vue + Vitest, Bun TypeScript MCP server.

**Spec:** `docs/superpowers/specs/2026-12-21-model-api-tokens-design.md` — read it first; Decisions 1–12 are binding (holder = admin user; effective = token grants ∩ holder live decision; core-only grants; tokens survive password change; secret shown once).

## Global Constraints

- Migrations: goose format, numbered `039_api_tokens.sql`, `-- +goose Up` / `-- +goose Down` both required.
- Swagger is the canonical contract; regenerate with `make swagger` only (go-swagger **v0.36.7** pinned — never another generator version).
- Passwords stay Argon2id-only; token secrets are high-entropy random (32 bytes, base64url) stored as **SHA-256 only** — never plaintext, never logged, never in audit details.
- Live authorization doctrine: every decision re-reads state from PostgreSQL; no permission snapshots at token issue.
- Bearer tokens only (`strictBearerToken`); failures use the standard ApiError envelope (401 UNAUTHORIZED) with no user enumeration.
- Frontend: shadcn-vue primitives only, no gradients, minimal animation; follow existing `AdminUsersPage` patterns.
- MCP mutating calls carry `Idempotency-Key`; backend errors surface verbatim, never paraphrased.
- Permission strings are exactly the `internal/authorization/catalog.go` constants (e.g. `"module.tasks.manage"`); core catalog has **29** entries; plugin permissions (`source != "core"`) are **not** grantable via tokens.

## Review Focus

1. **Secret leakage** — the secret must appear exactly once (create response), never in logs, audit rows, or list responses. → Task 7 test "create response carries the secret once and audit row carries none".
2. **Disabled holder kills token auth** even though password change does not (Decision 12) — a reasonable person expects disabling a user to immediately cut agent access. → Task 4 test "disabled holder ⇒ 401".
3. **Password change must NOT kill tokens** (Decision 12; surprising the other way — an admin rotating a password must not break their agent). → Task 4 test "auth_version bump does not invalidate token".
4. **Privilege-escalation guard** — a token grant the holder lacks must never authorize (intersection). → Task 5 test "holder allowed + token lacks grant ⇒ denied", "holder denied + token has grant ⇒ denied".
5. **Scope narrowing** — a board-scoped grant must not satisfy a global request; a module grant must not satisfy another module (mirrors `grants.go` matcher semantics). → Task 2 SQL tests.
6. **Garbage token = 401, no enumeration** — unknown `actfb_` id, malformed secret, revoked, expired all return the identical UNAUTHORIZED envelope. → Task 4 test.

---

### Task 1: Migration 039 + `internal/authtokens` types and CRUD store

**Files:**
- Create: `migrations/039_api_tokens.sql`
- Create: `internal/authtokens/tokens.go` (types + errors)
- Create: `internal/authtokens/store.go` (Create, ListForUser, Revoke, FindLiveByTokenID)
- Test: `internal/authtokens/store_test.go`

**Interfaces:**
- Consumes: `internal/postgres.DB` (same pattern as `internal/authorization/grants.go` GrantStore).
- Produces:
  ```go
  type TokenGrant struct {
      Permission string     `json:"permission"`
      BoardID    *uuid.UUID `json:"boardUuid,omitempty"`
      ModuleID   *uuid.UUID `json:"moduleUuid,omitempty"`
  }
  type Token struct {
      ID uuid.UUID; UserID uuid.UUID; Name string; SecretHash []byte
      Grants []TokenGrant; CreatedBy uuid.UUID; CreatedAt time.Time
      ExpiresAt *time.Time; LastUsedAt *time.Time; RevokedAt *time.Time
  }
  func NewTokenStore(db *postgres.DB) *TokenStore
  func (s *TokenStore) Create(ctx context.Context, t Token) error
  func (s *TokenStore) ListForUser(ctx context.Context, userID uuid.UUID) ([]Token, error) // any state, ORDER BY created_at DESC
  func (s *TokenStore) Revoke(ctx context.Context, tokenID uuid.UUID) error                // SET revoked_at=NOW() WHERE revoked_at IS NULL
  func (s *TokenStore) FindLiveByTokenID(ctx context.Context, tokenID uuid.UUID) (*Token, error) // revoked_at IS NULL AND (expires_at IS NULL OR expires_at > clock_timestamp()); ErrTokenNotFound otherwise
  var ErrTokenNotFound = errors.New("authtokens: token not found")
  ```

- [ ] **Step 1: Write migration `039_api_tokens.sql`** — `api_tokens` table per spec Decision 2 (id UUID PK, user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, secret_hash BYTEA NOT NULL, grants JSONB NOT NULL, created_by UUID NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NULL, last_used_at TIMESTAMPTZ NULL, revoked_at TIMESTAMPTZ NULL) plus `CREATE UNIQUE INDEX api_tokens_user_live_name_idx ON api_tokens (user_id, name) WHERE revoked_at IS NULL;` and `ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS token_id UUID NULL;` (no FK to keep audit rows independent of token deletion). Down section drops both.
- [ ] **Step 2: Write failing store tests** (`store_test.go`) using the existing test-DB helper pattern from `internal/authorization/grants_store_pg_test.go` (copy its setup; run migrations 001→039): create persists and lists; Revoke is idempotent (second Revoke does not change revoked_at); FindLiveByTokenID returns ErrTokenNotFound for revoked, expired (`expires_at` in the past), and unknown ids; unique live-name index rejects a second live token with the same (user_id, name) but allows reuse after revocation.
- [ ] **Step 3: Run tests, verify FAIL** — `go test ./internal/authtokens/` → FAIL (undefined: NewTokenStore / missing table).
- [ ] **Step 4: Implement types + store** mirroring `GrantStore` structure (nil-db guards returning `ErrNoDatabase`-style errors; `isUndefinedTable` tolerance not needed — migration is applied).
- [ ] **Step 5: Run tests, verify PASS** — `go test ./internal/authtokens/`.
- [ ] **Step 6: Commit** — `feat(authtokens): api_tokens migration 039 + token store`.

### Task 2: `HasTokenGrant` scope matching + `TouchLastUsed`

**Files:**
- Modify: `internal/authtokens/store.go`
- Test: `internal/authtokens/store_grants_test.go`

**Interfaces:**
- Produces:
  ```go
  // HasTokenGrant mirrors the permission_grants matcher in internal/authorization/grants.go
  // (hasGrantWith): a global grant matches only a global request; a board grant matches
  // that board and any module request within it; a module grant matches only that module.
  // The token itself must be live (not revoked, not expired) or this returns false.
  func (s *TokenStore) HasTokenGrant(ctx context.Context, tokenID uuid.UUID,
      permission string, boardID, moduleID *uuid.UUID) (bool, error)
  func (s *TokenStore) TouchLastUsed(ctx context.Context, tokenID uuid.UUID) error // throttling lives in the caller
  ```
- Consumes: nothing new (this method is what `authorization` later calls through its `TokenGrantChecker` interface — the signature uses only stdlib types so `authtokens` never imports `authorization`).

- [ ] **Step 1: Write failing SQL tests** — fixture token with grants `[{"permission":"board.read","boardUuid":"B1"}]`: global request (nil board) ⇒ false; board B1 request ⇒ true; module request within B1 ⇒ true; module request in board B2 ⇒ false; global grant (`{permission:"board.create"}`) matches global ⇒ true and board request ⇒ false; revoked token ⇒ false for everything; expired token ⇒ false.
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implement** — single SQL query over `jsonb_array_elements(grants)` mirroring the boolean structure of `hasGrantWith` in `internal/authorization/grants.go:115`; cast `g->>'boardUuid'` with `(g->>'boardUuid')::uuid` guarded by IS NOT NULL.
- [ ] **Step 4: Run, verify PASS.**
- [ ] **Step 5: Commit** — `feat(authtokens): token grant scope matching + last-used touch`.

### Task 3: Auth seam extension (`AuthContext`, `Principal.TokenID`)

**Files:**
- Modify: `internal/users/service.go:316` (`AuthenticateAccessToken`), `internal/users/service.go` (add `AuthContext`)
- Modify: `internal/users/http/handler.go:38` (interface), `internal/users/http/handler.go:419` (call site)
- Modify: `internal/httpapi/auth.go:20-56` (`AccessTokenAuthenticator`, `RequireUser`, `OptionalUser`)
- Modify: `internal/authorization/principal.go` (`Principal.TokenID`)
- Modify: `docs/p1-core-contracts.md` (AuthenticateAccessToken contract — add AuthContext return, JWT path returns zero TokenID)
- Test: update fakes in `internal/httpapi/auth_test.go`, `internal/users/service_test.go`, `internal/users/http/handler_test.go`, `internal/authorization/http/handler_test.go` and any other file found by `grep -rln "AuthenticateAccessToken(ctx" --include="*_test.go"`.

**Interfaces:**
- Produces:
  ```go
  // internal/users
  type AuthContext struct { TokenID uuid.UUID } // zero TokenID = JWT authentication
  func (us *UserService) AuthenticateAccessToken(ctx context.Context, token string) (*User, AuthContext, error)
  // internal/authorization
  type Principal struct { UserID uuid.UUID; GlobalRoles []string; TokenID uuid.UUID }
  // internal/httpapi: RequireUser sets principal.TokenID from the AuthContext before c.Set
  ```

- [ ] **Step 1: Update every fake/test first** — mechanical signature change `(ctx, token) (*users.User, users.AuthContext, error)`; run `go build ./...` and `go vet ./...` to enumerate all broken call sites.
- [ ] **Step 2: Run tests, verify FAIL** — compilation errors are the red state; `go test ./internal/httpapi/ ./internal/users/` records the baseline.
- [ ] **Step 3: Implement** — JWT path returns `AuthContext{}`; `RequireUser`/`OptionalUser` copy `authCtx.TokenID` into the Principal; add `TokenID uuid.UUID` to `authorization.Principal` with a doc comment ("zero for password-session JWTs; set when the bearer was an API token — authorization intersects token grants").
- [ ] **Step 4: Update `docs/p1-core-contracts.md`** in the same change — this is the explicit contract-migration note required by AGENTS.md.
- [ ] **Step 5: Run affected suites, verify PASS** — `go test ./internal/httpapi/ ./internal/users/ ./internal/authorization/...`.
- [ ] **Step 6: Commit** — `refactor(auth): AuthenticateAccessToken returns AuthContext; Principal carries TokenID`.

### Task 4: Token authentication path in `users.Service`

**Files:**
- Modify: `internal/users/service.go` (`NewUserService` gains a final `tokens TokenAuthenticator` param — nil disables token auth), new small interface + prefix routing in `AuthenticateAccessToken`
- Modify: `cmd/backend/main.go:139` (wire `authtokens.NewTokenStore(db)`)
- Test: `internal/users/service_tokens_test.go`

**Interfaces:**
- Consumes: `*authtokens.TokenStore.FindLiveByTokenID`, `.TouchLastUsed` (Task 1–2).
- Produces:
  ```go
  // internal/users — minimal interface so the service stays testable; authtokens
  // imports nothing from users/authorization, so users may import authtokens types.
  type TokenAuthenticator interface {
      FindLiveByTokenID(ctx context.Context, tokenID uuid.UUID) (*authtokens.Token, error)
      TouchLastUsed(ctx context.Context, tokenID uuid.UUID) error
  }
  const apiTokenPrefix = "actfb_"
  ```
  Parsing: token format `actfb_<uuid>_<secret>`; split into exactly 3 parts on `_`; SHA-256(secret) must equal `SecretHash` (**constant-time** compare via `crypto/subtle`); failure, unknown id, revoked, expired ⇒ `ErrUnauthorized` (identical to bad JWT — no enumeration). On success: load holder via existing `us.store.getUserByID`; `Disabled` ⇒ `ErrUnauthorized`; **do not check AuthVersion** (Decision 12); touch `last_used_at` at most once per 60s per token (in-memory `map[uuid.UUID]time.Time` guarded by a mutex is sufficient). Return `AuthContext{TokenID: id}`.

- [ ] **Step 1: Write failing tests** — fixture user + token row (insert through the real store): (a) valid token authenticates and returns the holder + AuthContext.TokenID; (b) wrong secret ⇒ 401-equivalent ErrUnauthorized; (c) revoked ⇒ ErrUnauthorized; (d) expired ⇒ ErrUnauthorized; (e) disabled holder ⇒ ErrUnauthorized despite valid secret; (f) bump holder's `auth_version` and authenticate again — **must succeed** (Decision 12); (g) malformed `actfb_` strings (2 parts, bad uuid, empty secret) ⇒ ErrUnauthorized; (h) non-prefixed token still takes the JWT path.
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implement** prefix routing in `AuthenticateAccessToken` (JWT code path untouched below the branch), the throttle map, and `subtle.ConstantTimeCompare`.
- [ ] **Step 4: Run, verify PASS** — `go test ./internal/users/ ./internal/authtokens/`.
- [ ] **Step 5: Wire in `cmd/backend/main.go`** — `tokenStore := authtokens.NewTokenStore(db)` before `users.NewUserService(db, cfg, mail.publisher, tokenStore)`; `go build ./...`.
- [ ] **Step 6: Commit** — `feat(users): authenticate actfb_ API tokens as the holder (survives password change)`.

### Task 5: Authorization intersection (token grants ∩ holder decision)

**Files:**
- Modify: `internal/authorization/authorizer.go` (option, interface, decide chain)
- Test: `internal/authorization/authorizer_tokens_test.go`

**Interfaces:**
- Consumes: a checker with the signature of `authtokens.TokenStore.HasTokenGrant` (duck-typed — `authorization` must not import `authtokens`).
- Produces:
  ```go
  type TokenGrantChecker interface {
      HasTokenGrant(ctx context.Context, tokenID uuid.UUID, permission string,
          boardID, moduleID *uuid.UUID) (bool, error)
  }
  func WithTokenGrants(checker TokenGrantChecker) AuthorizerOption
  // decide / decideWithGrants gain a final tokenID uuid.UUID parameter;
  // Authorize passes principal.TokenID; every other existing caller passes uuid.Nil
  // (grep "decideWithGrants(" and "a.decide(" to update them all).
  ```
  Semantics: only for `definition.Source == "core"` and `tokenID != uuid.Nil`; after the existing grant logic, `matched, err := checker.HasTokenGrant(ctx, tokenID, string(permission), scopeBoardID, scopeModuleID)`; on error fail closed (`Decision{}, err`); `decision.Allowed = decision.Allowed && matched`; if holder was allowed but not matched set `decision.Reason = "denied by token grants"`. Plugin permissions (`decidePlugin`) are untouched (tokens are core-only). Team-manage-own shortcut unchanged (token intersection still applies after it).

- [ ] **Step 1: Write failing tests** with a fake checker (map-backed): (a) holder allowed + token grant matches scope ⇒ Allowed; (b) holder allowed + token grant for a different board ⇒ denied with reason "denied by token grants"; (c) holder denied (no role/binding) + token grant present ⇒ still denied (the intersection cannot widen); (d) `tokenID == uuid.Nil` (JWT principal) ⇒ decision identical to today (regression guard); (e) checker error ⇒ `(Decision{}, err)` fail-closed.
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implement** the option, interface, parameter threading, and intersection.
- [ ] **Step 4: Run, verify PASS** — `go test ./internal/authorization/...` (the whole package: existing role/grant tests are the no-token regression suite).
- [ ] **Step 5: Wire in `cmd/backend/main.go`** — pass `tokenStore` as the `TokenGrantChecker` to the authorizer construction (find it near `authorization.NewAuthorizerService` / the option list); `go build ./...`.
- [ ] **Step 6: Commit** — `feat(authorization): intersect live decisions with API token grants`.

### Task 6: Admin token operations in `internal/access`

**Files:**
- Create: `internal/access/api_tokens.go` (service methods)
- Modify: `internal/access/service.go` (constructor gains the token store + registry fields, or a dedicated `ApiTokenService` struct — follow how `access.Service` composes its dependencies)
- Test: `internal/access/api_tokens_test.go`

**Interfaces:**
- Consumes: `*authtokens.TokenStore` (Task 1), `authorization.PermissionRegistry` (`.Lookup`), `*authorization.AuthorizerService.Authorize` (Task 5), secret generation.
- Produces:
  ```go
  type CreateApiTokenInput struct {
      HolderUserID uuid.UUID; Name string; Grants []authtokens.TokenGrant
      ExpiresAt *time.Time
  }
  type CreatedApiToken struct { authtokens.Token; Secret string } // Secret populated exactly once
  func (s *Service) CreateApiToken(ctx context.Context, actor authorization.Principal,
      in CreateApiTokenInput) (*CreatedApiToken, error)
  func (s *Service) ListApiTokens(ctx context.Context, actor authorization.Principal,
      holderUserID uuid.UUID) ([]authtokens.Token, error)
  func (s *Service) RevokeApiToken(ctx context.Context, actor authorization.Principal,
      tokenID uuid.UUID) error
  var ErrApiTokenNameRequired / ErrApiTokenGrantInvalid / ErrApiTokenGrantNotAllowed / ErrApiTokenNotFound
  ```
  Validation in `CreateApiToken` (all before any write): actor authorizes `platform.users.manage` (global scope, live re-read — mirror how `CreateUser` authorizes); name trimmed, 1–128 chars; grants array 1–64 entries; **each** grant: registry `Lookup(permission)` must succeed with `Source == "core"` else `ErrApiTokenGrantInvalid`; `authorizer.Authorize(ctx, actor, Permission(permission), scopeFor(grant))` must return `Allowed` else `ErrApiTokenGrantNotAllowed` (the creator admin can only delegate what they hold). Secret: 32 bytes `crypto/rand` → base64url (43 chars); `SecretHash = SHA-256(secret)`; token ID = `uuid.New()`. Audit: one `audit_events` row per mutation (`api_token.create` / `api_token.revoke`, resource_type `api_token`, resource_id = token id, `token_id` column set, details = `{holder, name, grants}` — **never the secret**).

- [ ] **Step 1: Write failing tests** — (a) create returns secret once and persists hash ≠ secret; (b) non-core permission in grant ⇒ `ErrApiTokenGrantInvalid` (registry fixture with a plugin permission); (c) grant outside actor's live decision ⇒ `ErrApiTokenGrantNotAllowed` (use the existing authorizer test fixtures for a non-admin actor); (d) list returns created token without any secret field; (e) revoke marks revoked and is reflected by `FindLiveByTokenID` ⇒ ErrTokenNotFound; (f) audit rows exist for create+revoke and their details JSON contains no secret substring; (g) actor without `platform.users.manage` ⇒ typed authorization error (mirror `CreateUser`'s deny test).
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implement** (audit INSERT mirrors `internal/authorization/bindings_store.go` `writeAudit`, extended with the `token_id` column from migration 039).
- [ ] **Step 4: Run, verify PASS** — `go test ./internal/access/ ./internal/authtokens/`.
- [ ] **Step 5: Commit** — `feat(access): admin API-token create/list/revoke with grant validation + audit`.

### Task 7: HTTP endpoints + swagger

**Files:**
- Modify: `internal/access/http/handler.go` (routes at the block ending `internal/access/http/handler.go:55`, handlers, error mapping in `writeServiceError`)
- Modify: `docs/swagger.yaml` (paths + definitions)
- Regenerate: `make swagger` (v0.36.7)
- Test: `internal/access/http/api_tokens_http_test.go`

**Interfaces:**
- Produces (all Bearer-auth; all under the standard ApiError envelope):
  - `POST /api/v2/admin/users/{userUuid}/api-tokens` → **201** `AdminApiTokenCreated` (`{uuid, name, secret, grants, expiresAt}` — secret only here); 401 UNAUTHORIZED; 403 FORBIDDEN; 404 USER_NOT_FOUND; 422 INVALID_VALUE (`name`/`grants` shape), 403 TOKEN_GRANT_NOT_ALLOWED (grant the creating admin does not hold), 422 TOKEN_GRANT_INVALID (non-core/unknown permission).
  - `GET /api/v2/admin/users/{userUuid}/api-tokens` → **200** `AdminApiTokensResponse` (items: `uuid, name, prefix` (first 12 chars of `actfb_<uuid>_…`), grants, createdAt, expiresAt, lastUsedAt, revokedAt — **no secret, no hash**).
  - `DELETE /api/v2/admin/api-tokens/{tokenUuid}` → **204**; 404 TOKEN_NOT_FOUND.
  - `GET /api/v2/admin/permissions` → **200** `PermissionCatalogResponse` (items: `permission, scopes, source, description` — **core only**, fed from `registry.List()` filtered `Source == "core"`; the registry instance comes from the authorizer the access handler already holds).
- Consumes: Task 6 service methods; `httpapi.CurrentPrincipal`; `pageParams`-style parsing not needed (no paging — tokens per user are bounded).

- [ ] **Step 1: Write failing HTTP tests** (follow `internal/access/http` test setup pattern): 201-with-secret-once (second create ≠ same secret; response JSON has no `secretHash`), 401 without bearer, 403 non-admin actor, 404 unknown holder user, DELETE-then-authenticate-fails round-trip is Task 10's job — here assert 204 + subsequent GET shows `revokedAt` set, 404 for unknown token id, catalog endpoint returns all 29 core permissions and zero plugin permissions (fixture registry with one registered plugin permission proves the filter).
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Add swagger paths + definitions** (place near the existing `/admin/users` paths; error-code tables follow the `x-error-codes` style of neighbouring entries), then `make swagger` and `git add internal/generated/openapi` — the generated model diff must contain only the new types.
- [ ] **Step 4: Implement handlers + `writeServiceError` mappings** (`ErrApiTokenNotFound`→404 TOKEN_NOT_FOUND, `ErrApiTokenGrantNotAllowed`→403 TOKEN_GRANT_NOT_ALLOWED, `ErrApiTokenGrantInvalid`→422 TOKEN_GRANT_INVALID, holder-not-found→404 USER_NOT_FOUND).
- [ ] **Step 5: Run, verify PASS** — `go test ./internal/access/...`; `go test ./internal/generated/...` if such tests exist.
- [ ] **Step 6: Commit** — `feat(access): api-token admin HTTP endpoints + swagger catalog`.

### Task 8: Frontend token manager

**Files:**
- Modify: `frontend/src/features/access/api.ts` (add `createApiToken`, `listApiTokens`, `revokeApiToken`, `listPermissions` to `accessApi`; parse errors via the existing error helper in that file)
- Modify: `frontend/src/shared/types/api.ts` (add `ApiTokenGrant`, `ApiToken`, `ApiTokenCreated`, `PermissionCatalogEntry` mirroring the swagger definitions)
- Create: `frontend/src/features/admin/components/ApiTokensPanel.vue` (list + create dialog + revoke)
- Create: `frontend/src/features/admin/apiTokensPresets.ts` (the three presets from spec Decision 6, as permission-string arrays copied **verbatim** from `internal/authorization/catalog.go` values)
- Modify: `frontend/src/features/admin/pages/AdminUsersPage.vue` (render the panel for the selected/created user; follow the page's existing section idioms)
- Test: `frontend/src/features/admin/components/ApiTokensPanel.test.ts`

**Interfaces:**
- Consumes: Task 7 endpoints; existing `accessApi` request helper and error mapping.
- Produces: `ApiTokensPanel` props `{ userId: string }`; emits nothing (self-contained; refetches on `created`/`revoked`).

- [ ] **Step 1: Write failing component tests** (Vitest + @vue/test-utils, mocking `accessApi` like `AdminUsersPage.test.ts` mocks its APIs): create dialog shows preset buttons; selecting the **Board operator** preset pre-checks exactly the 13 permissions of spec Decision 6 (`board.read`, `board.update`, `board.publish`, `board.participants.manage`, `module.create`, `module.update`, `module.delete`, `module.tasks.manage`, `module.submissions.read`, `deployment_templates.use`, `module.instances.admin`, `instance.start_own`, `instance.manage_own`); submit calls `createApiToken` with the checked grants; the one-time secret is rendered with a copy button and **disappears** after dialog close; revoke button calls `revokeApiToken` after a confirm dialog; the permission picker list comes from `listPermissions` (no hardcoded catalog).
- [ ] **Step 2: Run, verify FAIL** — `bun run vitest run src/features/admin/components/ApiTokensPanel.test.ts`.
- [ ] **Step 3: Implement** api client + types + presets + panel + page wiring (shadcn-vue Dialog/Checkbox/Button patterns already used in `AdminUsersPage`).
- [ ] **Step 4: Run, verify PASS** — targeted file, then `bun run test 2>&1 | grep -E "Test Files|Tests "` (full suite must stay green), `bun run typecheck`.
- [ ] **Step 5: Commit** — `feat(admin-ui): per-user API tokens with permission presets`.

### Task 9: MCP `actfb_task_create` (all four types)

**Files:**
- Modify: `mcp/actfb/src/tools.ts` (replace the `actfb_task_instance_create` entry with `actfb_task_create`; bump the tool count in `mcp/actfb/README.md` and `.opencode/skills/actfb-mcp/SKILL.md` from 16 to 16 — same count, one tool swapped)
- Modify: `mcp/actfb/README.md` + `.opencode/skills/actfb-mcp/SKILL.md` (document `ACTFB_TOKEN` as the intended credential and the new tool)

**Interfaces:**
- Consumes: `POST /api/v2/admin/boards/{b}/modules/{m}/tasks` (swagger `AdminTaskCreateRequest`, ~`docs/swagger.yaml:29425`).
- Produces: tool `actfb_task_create` with input `{board, module, type: "FLAG"|"MANUAL"|"INSTANCE"|"EXTENSION", title, description, category?, points?, visible?, acceptedAnswers?, checker?, extensionKey?, template?, version?}`:
  - FLAG: `submission {mode:"TEXT", checker: checker??"AUTO", text:{required:true,minLength:1,maxLength:1000}}`, `acceptedAnswers` required (array of strings); client-side error if missing.
  - MANUAL: same submission shape with `checker:"MANUAL"`; `acceptedAnswers` must be absent (backend rejects otherwise — surface verbatim).
  - INSTANCE: `submission.checker:"MANUAL"`, `instance {enabled:true, deploymentTemplateUuid: template, templateVersion: version}`; client-side error if template/version missing; requires the holder to hold `deployment_templates.use` (preset covers it) — backend errors surface verbatim.
  - EXTENSION: `extensionKey` required client-side; no `acceptedAnswers`; backend 422 findings surface verbatim.
  - FLAG/MANUAL/INSTANCE shared payload: `category: category ?? "general"`, `points ?? 100`, `visible: visible ?? true`.

- [ ] **Step 1: Implement the tool** (single entry, `switch` on `type` building the payload; keep `Idempotency-Key` behavior from the shared client).
- [ ] **Step 2: Smoke-test locally against actfb-prod** with an admin short-lived JWT first (pre-token): `bun run src/index.ts` + the stdio smoke script from `.opencode/skills/actfb-mcp/SKILL.md`, calling `actfb_task_create` for FLAG (create a scratch board first via `actfb_board_create`), MANUAL, INSTANCE (reuse an allowlisted template from earlier verify runs — `tplctl verify` artifacts), EXTENSION (expect the backend's honest 422 INVALID_VALUE about the missing provider — this is the **expected, correct** result).
- [ ] **Step 3: Update the two docs** (tool name, `ACTFB_TOKEN` note).
- [ ] **Step 4: Commit** — `feat(mcp): actfb_task_create for FLAG/MANUAL/INSTANCE/EXTENSION`.

### Task 10: Live E2E verification + ledger

**Files:**
- Modify: `docs/implementation-plan.md` (verification record)

**Interfaces:**
- Consumes: everything above, deployed to `~/actfb-deploy` (rebuild backend image + force-recreate; the worker error-chain lesson from 2026-12-20 applies — always force-recreate after rebuilding).

- [ ] **Step 1: Full local gates** — `go test ./...`, `go vet ./...`, `bun run test`, `bun run typecheck`, `bun run build` (record exit codes).
- [ ] **Step 2: Apply migration 039** to the actfb-prod Postgres and deploy the rebuilt backend (compose build + force-recreate backend).
- [ ] **Step 3: Create a token through the admin UI** (Playwright MCP: AdminUsersPage → admin user → API tokens → Board operator preset scoped to a fresh scratch board created via `actfb_board_create`) — screenshot the one-time secret dialog.
- [ ] **Step 4: Run the agent flow with `ACTFB_TOKEN` only** (no username/password in the MCP env): `actfb_health` (must show the holder identity), `actfb_task_create` FLAG with accepted answers, MANUAL, INSTANCE (pre-allowlist a template version for the scratch board first — `bin/tplctl verify` can create one, or reuse the MCP publish chain), then **revoke the token in the UI** and call `actfb_health` again — expect the verbatim 401 UNAUTHORIZED.
- [ ] **Step 5: Record** the outcomes (with evidence: statuses, UUIDs, the 401) in `docs/implementation-plan.md`; commit — `docs(plan): model API tokens verified end-to-end`.
