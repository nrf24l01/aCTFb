# Implementation roadmap and delivery gates

Implement incremental vertical slices in the current repository. Do not rewrite backend or migrate frameworks for visual work. Current repository/Swagger security contracts win over historical screenshots and this pack. Update visual-direction instructions in AGENTS.md/docs/frontend.md with owner-approved Industrial direction while preserving mandatory contract/security/work practices. Do not delete historical evidence; mark superseded styling guidance.

## P0 — baseline and contract reconnaissance

Record commit SHA, working tree status, toolchain, package scripts, routes, feature/components, shared API client, type sources, current theme and dependency versions. Read mandatory files listed by repository AGENTS.md. Run relevant current tests/build and record actual results. Use isolated local test deployment and disposable fixtures; no production mutation. Capture before screenshots matching the supplied archive where possible. Map all features against real endpoints/permission/feature flags. Produce a contract-gap table: feature, endpoint/field, current evidence, missing behavior, proposed compatible change, owner, test. Verify category, scores, review text, file/runtime support, task formats, board access and rating-hidden handling. Do not fabricate types from spec. Preserve known security fixes and accepted tests. Gate: existing baseline documented, blockers separated, no speculative mass changes.

## P1 — foundation and one reference vertical slice

1. Introduce semantic tokens/Industrial, theme registry, alternate theme fixture, typography and shared focus/control primitives. Scope changes; verify contrast and old screens remain usable.
2. Implement participant shell, board selection and module route layout. Keep route compatibility and real API clients.
3. Implement module grid/category grouping/search/filter and selected FLAG task pane, narrow full page, actual submit/verdict/history and progress update. Preserve idempotency and token handling.
4. Capture reference states at 1440, 1024, 390, 320 widths. Validate with realistic 30–60 tasks, long content, Cyrillic. Compare split vs modal using actual long/short tasks before expanding pattern. Gate: owner can inspect screenshots and real end-to-end flow; no mass styling before reference screen acceptance. If no interactive review possible, mark visual acceptance pending; do not claim approval.

## P2 — participant completion

Catalog, board lifecycle/join/leave states, profile, auth/public/denied/404, manual answer states, file/runtime panels where supported. Implement real capabilities only. Verify same UX for ongoing class and timed competition, team/individual. Add optional continue-working and theme selection with safe local preferences. Specialized module format views only after contract audit; unsupported areas remain truthful. Gate: regression across student screens and mobile, no hidden data or broken deep links.

## P3 — scoreboard

Deliver canonical ranking and own row. Add matrix and module filtering after API confirmation; if absent, propose additive contract work, preserve ranking. Chart/history, trends, first blood, projector as subsequent separate slices. Test access/rating hidden, team/individual, large fixture, refresh and narrow view. Gate: actual server scores and rank semantics preserved, no synthetic production data.

## P4 — organizer and admin

Build scoped studio shell, content workspace, full editor and review flow with actual permission and evidence handling. Preserve Markdown editor and payload builders. Implement access/staff/participants, board settings and global admin shell; migrate users/groups/templates/plugins/integrations incrementally. Do not change runtime/plugin isolation or provider semantics. Gate: create/edit/publish real task, submit as participant, review as authorized staff; unauthorized actions denied server-side; disabled features distinct from API failure.

## P5 — polish and release

Responsive audit, WCAG checks, keyboard/focus/reflow, theme consistency, performance profiling, screenshot coverage; fix regression against before-state behavior. Update docs, migration notes, and implementation plan statuses (implemented/partial/missing/blocked) with evidence. Run project-prescribed checks, e2e with real backend; no bypasses or fake API fallbacks. Roll out reversible frontend changes; if backend migrations were approved, include compatibility/rollback notes. No broad deployment changes without requirement.

## Work breakdown

Main agent owns domain mapping, router and shared contracts, merges and integration tests. Independent bounded work may be delegated to verified available subagents (theme primitives, reference screen review, scoreboard contract audit, admin workspace) with disjoint file scopes; follow AGENTS.md and do not claim delegation that did not occur. Avoid concurrent editing of shared token/router/client files. Use small commits or coherent patches. After each slice record changed files, commands actually executed with results, screenshot paths, remaining blockers, next slice. Never claim build/test success based on generated code.

## Not in scope by default

New framework, new auth system, new domain models solely to match UI, alternate learning/competition apps, fake KPI dashboard, reimplementation of Tiptap, public deployment of untested changes, arbitrary plugin/theme CSS execution. Backend extensions for scoreboard/category/review are allowed only after explicit contract gap and compatible implementation plan, not silently folded into styling work. No new analytics/tracking or storage of secrets. No global migration of routes just for naming.
