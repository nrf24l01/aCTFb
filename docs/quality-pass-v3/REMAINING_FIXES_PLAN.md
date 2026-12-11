# Remaining UI fixes implementation plan

**Goal:** close the confirmed gaps in `UI_RECHECK_2026-12-10.md`, preserving current
contracts and the prior uncommitted recheck fixes.
**Execution:** main agent only; owner explicitly requested no subagents and autonomous work.
**Architecture:** reuse `useEditorPageGuard`, typed API responses, shared pagination,
safe text/Markdown and shadcn controls. Coordinate session cookie mutation through Web Locks
where available; broadcast invalidation only, never tokens or drafts.
**Constraints:** no production/provider actions, new component libraries, fake capabilities,
client-side authorization, persistent answers/reports/tokens, pushes or artifact commits.

## Tasks (each: failing regression → minimal fix → focused verification)

Status as of 2026-12-10: all implemented and verified; evidence in
`UI_RECHECK_2026-12-10.md` ("Second fixes round") and `REDESIGN_V3_REPORT.md`.
Physical-device IME, screen-reader, INSTANCE/provider-lifecycle and owner visual
approval remain honestly unverified (see the recheck doc's outstanding gates).

- [x] Operator editors: `AdminTemplateEditorPage.vue`, `AdminSitePage.vue` and page tests.
  Add existing editor guards; preserve later edits when an earlier save resolves; ignore late
  route responses; do not validate/publish a draft revision that is no longer the editor revision.
  (`useEditorPageGuard` dirty nav + beforeunload; submitted-revision preservation; late
  validate/preview results discarded when the manifest changed again.)
- [x] Complete discovery: `AdminBoardPage.vue`, `AdminAccessGroupsPage.vue`,
  `ReviewSubmissionsPanel.vue` and tests. Respect canonical limit/offset/total; accessible
  review pagination (separate source offsets), stale-request generations; never silently
  replace an explicitly requested missing module with another module.
  (AdminBoardPage offset loop with "Selected module is unavailable" empty state; access
  groups "Load more groups"; review per-source TASK/PENTEST offsets with counter and
  authorized task-title resolution.)
- [x] Sessions: add a small `shared/api/sessionCoordination.ts` + tests; integrate client,
  auth API and session tests. Serialize refresh/login/logout cookie writes with Web Locks;
  invalidate remote-tab private state on login/logout; reject prior-identity refresh/replay.
  Test fallback without Web Locks/BroadcastChannel and real same-context multi-tab behavior.
  (`sessionCoordination.ts`: Web Locks + BroadcastChannel + storage fallback, no-secret
  events; client identity-generation guards; AppShell editor unmount on auth loss;
  `quality-v3-session-tabs.spec.ts` passes.)
- [x] Existing FLAG-answer replacement: `AdminTaskEditorPage.vue`, answer fields/shared form,
  and tests. Explicit accessible confirmation only when replacing already-configured secrets;
  Cancel preserves typed values and sends zero writes; confirm sends exactly one.
  (`useTaskEditorForm.submit(replacementConfirmed)` on page and dialog editors.)
- [x] Own manual evidence: `SubmissionHistory.vue`, `TaskPage.vue`, tests. Render authorized
  own text only for manual/instance report formats; never display FLAG submission text.
  (Opt-in `showSubmittedText` safe text prop.)
- [x] Secondary UI: mobile users composition, readable review task identification from permitted
  DTOs/reads, remove duplicate Studio link, YAML line numbers, actual auth-policy/missing-token
  copy. Keep safe text rendering and existing role boundaries.
  (Mobile users `<ul data-slot="users-compact">` + offset pagination; YAML gutter with scroll
  sync and aria-label; duplicate Studio entry removed; Register/ConfirmEmail recovery copy;
  legacy access alert now describes actual discovery/registration policy.)
- [x] Accessibility/regression gates: real-browser keyboard/IME/focus/reflow and automated
  accessibility checks where tooling allows; full frontend tests/build, Go tests/vet and
  real-backend domain regressions. Record exact blocked/unverified physical keyboard,
  screen-reader/provider gates rather than calling unsupported states passed.
  (`quality-v3-accessibility.spec.ts` both themes × 320/768/1440 + public recovery screens;
  IME guards in SearchPicker/MarkdownEditor; sanitizer scroll-region roles.)
- [x] Reconcile report and implementation ledger with actual evidence; leave all artifacts local.

## Review focus

1. Typing during save must remain dirty; new route/account cannot receive late old data.
2. Pagination must not omit later resources or relabel page-only data as the whole dataset.
3. Session coordination must not broadcast credentials or replay old-account writes as a new user.
4. Answer replacement cancellation must not clear input or send a request.
5. Rich/manual evidence must remain authorized, safe and proportional; FLAG secrets never render.

No separate approval checkpoint is needed: the owner asked to fix these identified defects
autonomously using the existing mandatory specification.
