# Sources, repository anchors and unresolved decisions

## Basis

Owner's design decisions in the discussion (2026-12-07): module is the learner's long-lived workspace; tasks categorized within a module; identical learning and competition UX; Industrial default with replaceable themes; rCTF scoreboard reference; distinct UI for different task/module scenarios. Prior screenshot audit: `ui-screenshots-2026-12-07.zip`, 44 desktop and 11 mobile screen captures plus contact sheets. The pack references these IDs, does not redistribute screenshots or claim new visual implementation.

Public sources re-opened for this pack:
- https://github.com/nrf24l01/actfb — README: Board access modes, module format inheritance, optional deployment/files/plugins/attack-defense/integration flags.
- https://github.com/nrf24l01/actfb/blob/main/docs/frontend.md — existing frontend stack, route list, shared client/types, authentication, submission idempotency, Markdown, security regression notes.
- https://github.com/nrf24l01/actfb/blob/main/AGENTS.md — mandatory repo reading, source-of-truth policy, vertical slices and reporting.
- https://github.com/CTFd/CTFd — challenge-board reference.
- https://github.com/otter-sec/rctf — scoreboard reference.

This is not a full source-code audit or a running-app test. Repository docs can lag code; the current checkout and approved Swagger contract are authoritative. Reinspect exact endpoints, code and tests during P0, record commit SHA. Reference products are inspiration, not code reuse or evidence that aCTFb supports their features.

## Concrete implementation anchors to verify

| Anchor from frontend documentation | Preserve / inspect |
|---|---|
| `frontend/`, `src/features/**`, `App.vue` | Vue 3, TypeScript, Vite/Bun, feature structure and router |
| `src/shared/types/api.ts`, `docs/swagger.yaml` | optional properties, real types, no invented fields |
| `src/shared/config/env.ts`, `src/shared/api/client.ts` | versioned API path, centralized auth/error/refresh |
| `src/features/boards/components/FlagSubmitForm.vue` | idempotent retry, secret handling, actual verdict |
| `src/features/admin/taskPayload.ts` | policy defaults and write-only accepted answers |
| `src/shared/components/MarkdownEditor.vue` | shared Markdown model and Visual/Source modes |
| `docs/p1-core-contracts.md`, `docs/access-authorization.md` | scoped RBAC, join and membership |
| `docs/deployment-templates.md`, `docs/runtime-instances.md`, plugin docs | actual lifecycle, isolation, grants, safe options |
| `docs/implementation-plan.md` | actual statuses and evidence |

Known documentation constraints: access token in memory only, refresh cookie HttpOnly, shared single-flight refresh, no raw answer echo; FLAG default submission bounds must not be arbitrarily shortened; rating hidden must remain honest. Preserve security regression tests, no shortcuts. Old AGENTS/frontend styling references to Proxier conflict with new visual direction and should be explicitly superseded by owner-approved redesign, not silently ignored. Keep all other instructions.

## Gaps to investigate, not assumed bugs or implemented features

| Target | Question / decision |
|---|---|
| Category grouping | Is a category field already present and returned for visible tasks? If not, propose minimal additive contract/migration; no parsing task titles. |
| Scoreboard matrix | Does authorized scoreboard expose per-task results and visible task metadata? If not, design scoped endpoint/extension; never query private submissions. |
| History/trends | Does API return timestamped canonical score events/snapshots, including corrections? If not, defer chart. |
| Module rank | Is ranking defined at module scope? No fabricated rank from visible subset. |
| Manual review | Can staff retrieve actual submission content/files? Confirm permissions and redaction; if missing, propose minimal scoped API. |
| Access mode | Verify actual legacy state vs absent DTO property; preserve genuinely legacy behavior. |
| Feature flags | Identify explicit capability source; 404 alone is not proof of disabled feature. |
| Runtime and A/D/Pentest | Verify current formats and implemented actions; no inferred endpoints or pretend states. |
| Theme persistence | Local validated preference first; server/deployment configuration and branding require separate approval/contract if absent. |
| Continue working | Local non-sensitive last route first, reauthorize; cross-device optional. |

## Working defaults, not explicit owner approval of every detail

- Split task pane for wide module workspace; full page at narrow widths; validate against modal on real short/long tasks. Do not force split for everyone.
- IBM Plex Sans + Mono, restrained radius 4–6px, seed Industrial palette from brainstorm (control border adjusted for stronger contrast), standard desktop grid target 4–6 columns. Fine tuning after rendered review.
- Alternate theme fixture to prove extensibility; no commitment to ship all themes in initial release.
- Studio route additions, module scoreboard filtering, history, matrix, first blood, presentation mode are proposed; scope subject to actual API and phase gates.

Never claim that the owner approved an implementation, a screenshot, or backend change merely because this document proposes it.
