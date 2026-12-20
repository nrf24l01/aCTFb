# Design: API tokens with per-token permission grants (model/agent access)

Date: 2026-12-21
Status: draft for owner approval
Owner decision on record: **Design B** — token-scoped permission subset; admin creates
the token for a (possibly admin) user; the token is the access credential for that
user's AI agent (the aCTFb MCP server).

## Intent and why

The owner wants the AI agent (MCP) to operate boards with full board access, but the
credential must not be a platform-admin login. Today the only bearer credential is a
short-lived JWT from password login. The owner's flow: an admin opens a user's profile,
creates an API token, and selects exactly which permissions the token grants. The agent
then runs with that token (`ACTFB_TOKEN`) — least privilege, revocable, no password in
the agent's config.

## Goals

- Admin can create an API token for any user, selecting permission grants per token
  (permission × scope: global / board / board+module).
- Token authenticates as the holder user; every authorization decision is computed
  from the token's grants **intersected with the holder's live permissions** (a token
  never exceeds its holder — privilege-escalation guard).
- All 27 core permissions are grantable, including `board.create` for agents that
  create their own boards; presets make common agent profiles one-click.
- Live semantics everywhere: disabling the holder, revoking the token, or revoking a
  binding the token depends on takes effect on the next request. No frozen-at-issue
  permission snapshots.
- The aCTFb MCP server works unchanged with `ACTFB_TOKEN` (it already sends bearer
  tokens) and gains `actfb_task_create` supporting all four task types
  (FLAG / MANUAL / INSTANCE / EXTENSION — EXTENSION fails honestly with the backend's
  validation error when no provider is installed).

## Non-goals

- No self-service token creation by non-admin users (admin-driven only, per owner).
- No OAuth client credentials flow, no refresh tokens, no scopes beyond the existing
  permission catalog.
- No change to JWT login, session revocation, or the A+D Git personal-token mechanism
  (separate, repo-scoped, stays as is).
- No per-token audit identity beyond the holder (audit rows attribute to the holder
  user; a `token_id` column is added to `audit_events` for attribution without a new
  principal concept).

## Anti-goals (failure modes to avoid)

- A second authorization system that drifts from `internal/authorization` (roles,
  grants, role matrix, live re-read doctrine).
- Token secrets stored in plaintext or logged.
- Token grants that bypass the holder check (would let a token for user X do things X
  cannot).
- Permission picker UIs hand-maintaining the catalog instead of reading the registry.

## Constraints

- Auth middleware contract: `internal/httpapi` accepts Bearer tokens only
  (`strictBearerToken`); `AccessTokenAuthenticator.AuthenticateAccessToken` is the
  single seam. Passwords are Argon2id-only; random token secrets may use SHA-256
  storage (high-entropy secret, not user-chosen — index lookup + constant-time
  compare).
- `authorization.Principal` is `{UserID, GlobalRoles}` and `Authorize` re-reads all
  state from PostgreSQL per decision. Token grants must ride the same live path.
- Migrations are numbered sequentially; latest is 038. Next is 039.
- Swagger (`docs/swagger.yaml`) is the canonical HTTP contract; new endpoints get
  definitions, error codes, and `x-required-permissions`.
- Frontend: shadcn-vue primitives only, existing admin page patterns
  (`AdminUsersPage` is the host surface).

## Approaches considered

### A — Token = credential, permissions = user's RBAC (rejected)
Token authenticates as the user; perms come from the user's role bindings. Admin
"selects perms" by managing bindings. Cheapest, but one user's tokens share one
permission set and the admin cannot grant a *subset* per token — does not satisfy the
owner's explicit "select what perms grant" per token.

### B — Token-scoped permission subset (chosen)
Each token stores its own grant list. Auth resolves the holder, then authorization
decides with `token grants ∩ holder's live permissions`. GitHub fine-grained PAT
model. Chosen because it matches the owner's decision and keeps one permission
vocabulary (the existing 27-permission catalog) — no new permission names, only a new
way to attach them.

### C — Token-for-JWT exchange (rejected)
Exchange the token for a short JWT carrying a token claim. Would freeze grants at
exchange time or require re-exchange logic in every client; contradicts the live
re-read doctrine and adds a second credential class.

## Decided (owner + design calls)

1. **Token format**: `actfb_<tokenID>_<secret>`; `tokenID` is a UUID enabling O(1)
   lookup; `secret` is 32 random bytes (base64url). Store SHA-256(secret) only;
   verify constant-time. Prefix shown in UI: first 12 chars.
2. **Storage** (migration 039): `api_tokens` — `id UUID PK`, `user_id UUID NOT NULL
   REFERENCES users`, `name TEXT NOT NULL`, `secret_hash BYTEA NOT NULL`,
   `grants JSONB NOT NULL` (array of `{permission, boardUuid?, moduleUuid?}` validated
   against the registry at write time), `created_by UUID NOT NULL`,
   `created_at/expires_at/last_used_at/revoked_at TIMESTAMPTZ`. Partial unique index
   guarantees one live token per (name, user). `audit_events` gains nullable
   `token_id UUID`.
3. **Authentication path**: `AuthenticateAccessToken` detects the `actfb_` prefix and
   routes to a token store (JWT path untouched otherwise). Builds the holder user
   (disabled holder ⇒ 401; expired/revoked token ⇒ 401) and sets `Principal.TokenID`.
4. **Authorization path**: `Authorize` loads the token row live (same transaction
   pattern as roles), checks expiry/revocation, computes effective grants, intersects
   with the holder's own decision, and audits with `token_id`. Unknown permission in a
   grant ⇒ deny (registry lookup, same as today). Expired binding or lost binding ⇒
   the intersection is empty ⇒ deny.
5. **Admin HTTP** (all `x-required-permissions: platform.users.manage` + the grant
   being given must itself be within the creating admin's own live permissions):
   - `POST /api/v2/admin/users/{userUuid}/api-tokens` → 201, returns the secret
     exactly once.
   - `GET /api/v2/admin/users/{userUuid}/api-tokens` → list (id, name, prefix,
     grants, created, last used, expiry, revoked).
   - `DELETE /api/v2/admin/api-tokens/{tokenUuid}` → revoke (204).
   - `GET /api/v2/admin/permissions` → registry catalog for the picker (new read;
     registry `List()` already exists).
6. **Frontend**: `AdminUsersPage` per-user "API tokens" section — create dialog with
   name, optional expiry, permission picker grouped by scope (global / per board /
   per module) fed by `GET /admin/permissions`, and three presets:
   - **Board operator (agent)**: board.read/update/publish, module.create/update/
     delete/tasks.manage/submissions.read, instance.start_own/manage_own, scoped to
     selected boards.
   - **Board creator (agent)**: preset above + global `board.create`.
   - **Read-only (agent)**: board.read + submissions.read scoped to selected boards.
   Secret is shown once with a copy button; tokens list shows prefix/last-used and
   revoke.
7. **MCP** (`mcp/actfb`): document `ACTFB_TOKEN` as the intended credential; replace
   `actfb_task_instance_create` with `actfb_task_create` accepting
   `type: FLAG|MANUAL|INSTANCE|EXTENSION` (payload fields per swagger
   `AdminTaskCreateRequest`; FLAG takes `acceptedAnswers`, INSTANCE validates template
   binding presence client-side and returns backend errors verbatim, EXTENSION sends
   `extensionKey` and surfaces backend 422 findings honestly). Existing tools keep
   working under token auth; `actfb_board_create`/`actfb_allowlist` etc. fail with the
   backend's 403 verbatim when the token lacks the grant — errors are never
   paraphrased.
8. **Verification slice**: service tests (grant validation, intersection, live
   revocation), HTTP tests (create-once secret, revoke, disabled holder), an
   end-to-end Playwright-free check via the MCP against the live stack (token created
   in UI → task created as agent → revoke → 401).

## Left to the builder

- Exact JSONB validation and index choices; whether `grants` needs a GIN index
  (unlikely at expected volume).
- Error-code naming for token failures (`TOKEN_NOT_FOUND`, `TOKEN_EXPIRED` mapped to
  401 UNAUTHORIZED envelope) following existing problem conventions.
- Whether `last_used_at` updates throttle (recommended: at most once per minute per
  token).
- Frontend component decomposition inside the existing admin feature folder.

## Verification gate

Nothing in this design is "done" without: `go test ./...` green, swagger regenerated
if the toolchain requires, frontend typecheck+tests green, and the live MCP round-trip
(create token with Board-operator preset → `actfb_board_create` → `actfb_task_create`
FLAG/MANUAL/INSTANCE → revoke → 401) recorded in `docs/implementation-plan.md`.
