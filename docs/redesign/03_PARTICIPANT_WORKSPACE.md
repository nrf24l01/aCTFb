# Participant experience — primary specification

## Boards catalog

Default authenticated entry: joined boards, available boards if supported, join by code. No duplicate cards for joined/public overlap. Show board name, meaningful short description, relevant schedule and membership, optional module count/progress only from authorized data. Prefer compact rows or modest 2–3 column grid, not a long single-column stack of huge cards. One clear action per board (Open, View, Join as applicable). Board link never enrolls implicitly. Join-code dialog handles invalid, expired or restricted code with backend error. Continue working is secondary and only when a valid prior module exists. Public users see only discoverable content and explicit sign-in/join actions.

## Board overview

Board title, optional description and relevant state (scheduled, active, ended, membership), module list as dominant content. Per module: name, meaningful description if short, available progress, link. Show format if it helps predict interaction, not raw enum. Scoreboard and team actions in navigation, leave in overflow/settings with appropriate confirmation. When unjoined or denied, show authoritative reason and allowed next action, not an empty module grid. For completed board show actual result and available actions; do not assume completion and closure mean same thing.

## Module workspace: reference desktop layout

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ aCTFb / Board ▾    Module ▾                Scoreboard  Team   Account ▾ │
├──────────────────────────────────────────────────────────────────────────┤
│ Web Exploitation                               450 pts     4/18 solved  │
│ Optional meaningful module description                                  │
│ ━━━━━━━━━━━───────────────────────────────────────────────────────────  │
│ [Search challenges________]  All  Unsolved  Solved        [category ▾]   │
│ SQL Injection       3/4                                                 │
│ [ Basic SELECT  ✓ ] [ UNION SELECT ✓ ] [ Blind SQLi ✓ ] [ Time based ]  │
│ [ 50 pts          ] [ 100 pts        ] [ 150 pts     ] [ 200 pts    ]  │
│ SSTI                1/4                                                 │
│ [ Basics ✓ ]        [ Jinja2 ]         [ Twig ]        [ Sandbox ]      │
│ XSS                 0/4                                                 │
│ [ Reflected ]       [ Stored ]         [ DOM XSS ]     [ CSP bypass ]   │
└──────────────────────────────────────────────────────────────────────────┘
```

All names and numbers are demo data. The UI must use real visible tasks and score. Use natural ordering from backend, with stable grouping and stable fallback for missing category. Avoid ordering by translated label when server ordering exists. Search matches visible titles/categories; do not search hidden tasks. Filters update locally when the authorized list is complete, otherwise use server pagination/filtering. Keep category group headers and counts meaningful: clearly distinguish filtered result count from total. Empty filter result offers clear filters. A category anchor/jump menu is optional if many groups; no separate category page.

Tiles: left-aligned title, points on second line, state icon/label; 80–96px target height for short titles, grow for long text, consistent row alignment. Solved = subdued surface plus check, never color alone. Pending/manual/rejected states must follow actual verdict semantics. Locked/closed tasks only if API permits revealing them; show reason and no actionable submit. Do not repeat module format/category in each tile. No solve counts, difficulty or first-blood labels unless available and useful. Keyboard order follows visual order; Enter opens, focus clearly visible. No `Refresh` next to heading by default.

## Opening tasks (proposed default, validate in P1)

Wide viewport: URL-driven split pane. At content width ~1000px or more, grid reflows left into 2–3 columns or compact list; right detail pane ~480–680px, independently scrollable. Keep categories, search and selected tile visible where feasible. Panel header: title, actual points, status, expand and close. Close must restore focus and prior grid scroll; switching task updates URL; Back/Forward restores correct state. Direct URL reload works, including unauthorized/missing task. Avoid forcing modal focus trap in a non-modal split pane. Do not make selected task a second independent source of truth.

Narrow/split-browser viewport: full-page task detail with clear return to module, no two tiny columns. Expansion on wide desktop uses the same detail components and retains route context. Validate split against a CTFd-style dialog using real tasks and long descriptions; use modal only as a deliberate alternative if it improves frequent short-flag workflow. Do not build three competing layouts before evaluation. No task content should require horizontal body scroll.

```text
┌─────────────────────────────┬─────────────────────────────────────────┐
│ Web Exploitation           │ Blind SQLi                  [↗] [×]    │
│ Search / All / Unsolved     │ 150 points · Unsolved                  │
│ SQL Injection               │                                         │
│ Basic SELECT          ✓     │ Description (safe rendered Markdown)    │
│ UNION SELECT          ✓     │ Files / connection details if provided │
│ Blind SQLi          ▸       │                                         │
│ Time based                  │ [ flag{...}________________ ] [Submit] │
│ SSTI                        │ Inline verdict                          │
│ ...                         │ Submission history                     │
└─────────────────────────────┴─────────────────────────────────────────┘
```

Detail should be organized in reading order: header, condition, task attachments/resources, runtime panel if relevant, answer composer, feedback, submission history. Keep short FLAG composer accessible while reading (sticky only if it never hides content, mobile keyboard or focused elements). Use real task content and safe Markdown renderer; never inject arbitrary HTML or unsafe links. Provide copy affordance for commands/connection data when allowed. History should be compact and collapsed only if discoverable; do not expose submitted flags or accepted answers.

## Task format and submission adapters

Separate module format renderer from submission composer. Resolve from actual module format, submission mode/checker and feature flags; labels below are UI descriptions, not invented enums.

| Scenario | Primary composition | Interaction |
|---|---|---|
| TASKS, flag/short automatically checked text | compact tile + split/detail | labeled single input or suitable text area, submit, inline verdict, attempts |
| TASKS, longer manual answer | expanded writing surface | multiline/Markdown editor if supported, file controls if allowed, explicit submit for review, server pending/accepted/rejected feedback |
| File submission | allowed composer attachment section | constraints from policy, upload/scan/finalize states as actual API exposes; no fake uploads |
| Runtime-backed task | contextual runtime panel | provisioning/stopping/expiry/connection states from provider contract, safe copy; no pretend success |
| ATTACK_DEFENSE | service-centric workspace | authorized service/checker/round or exploit/patch controls matching actual contracts; no pretend live dashboard |
| PENTEST | lab/report-centric workspace | real environment and scope, connection info, relevant tasks/report submission and review |
| Unknown/unsupported | safe informative fallback | preserve authorized read-only content and show supported next action; no guessing a submission payload |

Do not change existing module format inheritance or invent a new format to model runtime. Verify whether current repository supports each capability end to end; retain existing honest feature-disabled states when unavailable. Runtime operation must distinguish queued, provisioning, running, stopping, expired and failed only as supported by actual lifecycle; no fake timer or local success. Poll only while relevant, cancel on route/auth changes. Do not render provider credentials or unsafe options.

## Submission states

- Idle: label and policy-relevant constraints, not boilerplate. Use existing idempotency strategy. Do not impose shorter length than contract. Preserve secrets in memory only as required for safe retry; never in URL, browser persistence, log or analytics.
- Sending: prevent duplicate action, keep layout stable. For network retry of same attempt preserve idempotency key and payload per existing implementation; a new attempt gets a new key. Reuse shared API client.
- Rejected: actual server verdict and appropriate retry action. No exposure of accepted answer; no false solved state. Distinguish invalid input, network error and negative verdict.
- Accepted: update tile, own progress and score from authorized server result/refetch; show confirmation inline and optional next task (never auto-navigate). Already-solved response handled according to contract. Do not double count.
- Pending: show review status, no optimistic award. For manual rejection, feedback when returned, resubmit only if policy permits. Keep text/attachments according to existing privacy rules; no storing answer drafts locally without explicit design/security approval.
- Rate-limit, ended, access revoked, stale task: actionable server-derived message, disable unsupported actions and refresh affected authorized state. Never show stale private content after scope loss.

## Mobile

At 390px, header 48–56px, module selector reachable in one tap, page padding 16px, grid 1–2 columns depending title/content. Search + filters may wrap deliberately. Use minimum 44px touch targets where feasible. Category headers stay concise. Task is full page; input and submit remain visible with keyboard, no sticky overlay collision. Mobile users must reach any task and return to same scroll position. Tables can locally scroll with visible affordance; non-matrix admin tables use responsive rows. Test 320px and long Cyrillic names.
