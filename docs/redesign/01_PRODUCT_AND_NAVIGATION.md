# Product architecture and navigation

## North star

A learner arrives, opens a board, selects a module and spends the entire session solving tasks without losing context. A competition participant follows exactly the same path. Optimize repeated actions during a two-hour session, not the first five seconds of a dashboard demo.

### Domain and presentation boundaries

- Board: access, membership, scheduling, participation, rating and modules. A board can be an ongoing class or a timed competition. No separate learning/competition shells or duplicated routes.
- Module: primary working surface. Existing module format controls the workspace renderer.
- Category: grouping/presentation within TASKS; use an existing authorized category field if present. It is not necessarily a backend entity; do not introduce a mandatory category hierarchy or route. Define a stable uncategorized fallback, do not infer category from titles.
- Task: independently linkable detail, not necessarily a full document navigation. Task format, submission mode and checker are different concepts; resolve them against current contracts. Do not invent a task format enum for UI convenience.
- Submission: server-owned attempt, verdict and result. Status is not inferred from a local optimistic flag.

## Shells

### Participant shell

A compact horizontal header (56px) with product identity linking to boards, board context selector when inside a board, module selector when inside a module, contextual Scoreboard and Team links only when permitted, account menu. No persistent global sidebar. At narrow widths collapse secondary controls into a menu; module selector remains directly discoverable. Avoid repeated page title in three different breadcrumb/header levels. Board and module switches show only authorized destinations and never enroll a user implicitly.

Board overview is a compact module selector, not a mandatory landing with decorative metrics. A board with a single available module may offer a prominent open-module action; optional redirect only when it does not skip join/access/scheduling checks. Support direct links. Show dates, membership and registration actions when relevant, using server authority.

Module header: name, optional meaningful description, own score/progress if available, schedule only if applicable. Filters and categories below. Keep navigation compact during long scroll; sticky controls must not consume excessive height. Category anchors jump to visible groups, never create another routing tier.

### Organizer shell

A contextual sidebar for a selected board and its management areas. Organizer must not need global-admin privileges to access a board they are allowed to manage. Board switching and participant view link must preserve correct scope. Separate board management from platform management. Hide unauthorized controls but rely on API authorization. See 05.

### Platform admin shell

Persistent sidebar with platform-wide sections based on permissions and enabled integrations. No giant index of generic cards. Separate app-wide settings from board-scoped settings. Keep existing access restrictions.

## Existing route compatibility

Keep existing documented route URLs (verify router before editing):

| Current path | Target presentation |
|---|---|
| `/boards` | Board catalog / joined boards / join code |
| `/boards/:board` | Board context, module selection, enrollment |
| `/boards/:board/modules/:module` | Module workspace |
| `/boards/:board/modules/:module/tasks/:task` | Same workspace with selected task on wide screen; detail on narrow screen |
| `/boards/:board/scoreboard` | Board scoreboard, optional module filter if supported |
| `/boards/:board/staff` | Scoped organizer access; preserve links or safe redirects |
| `/profile` | Account/security settings |
| `/admin/boards` and `/admin/boards/:board` | Existing global-admin entry paths; adapt shell without breaking links |
| `/sign-in`, `/register`, reset/confirm routes | Public/auth shell |

Parameter names illustrative; use actual router identifiers. Additional studio routes are optional, not permission shortcuts. Any route migration needs backward-compatible redirects, auth guards, deep-link and reload tests.

## Capability-driven behavior

A board's membership, visibility, time window, rating visibility and allowed actions must come from current backend responses. Feature flags for files, deployment, plugins, attack/defense, integrations must be distinguished from transient failures and permission denial. Missing optional fields are not proof of false/true or legacy mode. Centralize mapping in a typed adapter with tests; no duplicated ad hoc heuristics. Render only truthful states, never broaden access because a UI branch lacks a permission field.

No local role switching that affects authorization. A participant-view preview must never leak organizer-only data or implicitly submit on behalf of someone else.

## Interaction contracts

- Search/filter within the current authorized module. Preserve scroll, selection and filters across task opening, closing and Back/Forward. URL task ID is authoritative. Only non-sensitive preferences may persist; scope by board/module and account or clear on account change.
- Continue working (optional P1): remember last authorized board/module, validate again on return, fallback gracefully if unavailable. No persistence of flags, answers, tokens, private content or cross-account leakage.
- Use honest loading, stale, denied, empty, not-found and disabled states. Keep last confirmed content during safe background refresh only within the same authorization scope; clear sensitive caches on scope/auth change. No global refresh button everywhere.
- Keep external tool usage in mind: users switch between browser, IDE, terminal and Burp. Design for half-width windows and keyboard navigation. Never force focus away during background updates.
