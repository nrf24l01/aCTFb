# 08 — Error handling and feedback: mandatory shared interaction contract

This is a P0 cross-cutting requirement, not a notification-library migration. Inspect the existing HTTP client, response schemas, refresh mechanism, validation and shadcn-vue components before choosing implementation names. Existing wire semantics and privacy/security rules are authoritative. Illustrative strings below are English UI copy, not assertions about existing server error codes. Apply to both Industrial and Graphite. Do not send raw response bodies to the UI or invent server guarantees.

## E01 — One normalized error model

Create/reuse one typed boundary adapter for API, network, timeout, cancellation and unexpected client failures. Retain the HTTP status, documented machine code, validated field violations, retry-after metadata, safe correlation/request ID if provided, operation context and whether the operation's outcome is known. A conceptual discriminated union may distinguish `validation`, `unauthenticated`, `forbidden`, `not_found`, `conflict`, `rate_limited`, `unavailable`, `network`, `timeout`, `cancelled`, `unknown`. Do not add these strings as backend enums blindly. Map documented codes first, HTTP status second; domain errors may share a status. Treat server text as untrusted; only display approved safe fields/text, escaped as text. Unknown codes get a useful operation-specific fallback, not `undefined`, `[object Object]`, JSON, stack trace, SQL or a generic red toast. Keep diagnostic detail separate, sanitized and permission-appropriate. Never include a flag, answer, authorization header, secret, token, personal submission content or arbitrary request body in analytics, browser logs, feedback or error reports. A correlation ID is optional, never synthesized to imply server tracing. Abort/stale request is not an error notification.

## E02 — Placement, persistence and priority

| Event | Surface | Persistence and action |
|---|---|---|
| Invalid individual input | FieldError under relevant control | remains until corrected or validated again; label and aria-describedby |
| Multiple invalid fields | field errors + short linked form summary when needed | focus summary or first invalid field, no duplicate toast |
| Domain verdict (incorrect/accepted/pending/rejected) | SubmissionVerdict in task content | persistent latest result, relevant history, announced once; not a transport error |
| Save/publish/review request failed | inline form/action alert | until resolved/dismissed if safe; preserve input, retry/reconcile |
| Section could not initially load | local ErrorState replacing that section | Retry only affected fetch, leave siblings operational |
| Background refresh failed with usable cache | subtle stale indicator/banner | keep permitted data, last successful update, retry |
| Offline or systemic interruption | app-level status banner | while applicable; avoid stacking per-request notifications |
| Route inaccessible or absent | dedicated route state | useful back link, do not expose hidden entity metadata |
| Noncritical completed action | toast | short 4–6s default, dismissible; copy/publish/save if inline status insufficient |
| Urgent failure that cannot be handled locally | persistent banner or actionable toast fallback | not auto-dismissed if action required; navigate to affected scope |
| Destructive or consequential action | accessible confirmation dialog | before request; pending/result in same context |

Exactly one primary announcement/feedback surface per event; a form summary may link to field errors without repeating them in toast. A durable status may coexist with a transient announcement only when needed; never triple-report the same failure. Toasts never replace validation, verdict, permission boundary or save failure. Do not toast every successful fetch, refresh, heartbeat, poll, keystroke or solved-state revalidation. Avoid a wall of error badges. Scope notifications by operation/resource, coalesce duplicates from retries/polling, cap visible noncritical stack (target 3), clear prior account scope on session change. Toast layer should remain operable with a modal and not intercept task input or mobile keyboard; no second focus trap. Use existing Sonner/shadcn-vue integration if present; adopt another dependency only if necessary. No browser alert/confirm/prompt for normal app UI.

## E03 — HTTP and domain behavior

| Response | Required behavior |
|---|---|
| 400 / 422 | documented violations mapped to actual fields; unmapped errors to form summary; preserve values |
| 401 | shared single-flight session refresh where existing policy permits; at most one eligible retry; stop loops; sign-in on terminal failure |
| 403 | permission-specific local or route state; no retry storm, no protected cached content; avoid revealing whether concealed resource exists |
| 404 | distinguish missing/deleted route, invalid link, disabled capability only if contract proves distinction; privacy policy may intentionally collapse 403/404 |
| 409 / 412 | conflict workflow; explain resource changed or operation conflicts; fetch current state and allow safe reconciliation, no silent overwrite |
| 413 | attachment/request too large; actual configured limit if known, preserve other inputs |
| 415 | unsupported file/content type; give actual accepted types if known |
| 429 | scoped rate-limit message; respect valid Retry-After (seconds/date); disable relevant action until allowed when known, never invent cooldown |
| 5xx / unavailable | operation-specific error, retry safe reads with bounded backoff or manual action; uncertain writes must reconcile first |
| network/timeout | distinguish outcome unknown from rejected; preserve context; no automatic unsafe replay |
| canceled | no toast; do not allow obsolete responses to overwrite current data |

401 does not always mean invalid password: login/verification endpoints have their own approved copy. Avoid refreshing a refresh request or repeatedly attempting an unauthorized operation. Preserve safe return URL (internal validated route only), no secrets in URL. Never auto-send a flag, review decision, publish, upload or deletion after reauthentication without the server's explicit replay/idempotency guarantees; otherwise require user action after reconciliation. Authorization enforced by server, not just hidden buttons. Offline browser signal is a hint, not proof server unavailable; distinguish connection lost from application fault. A timeout after submit may mean accepted on server; show `Could not confirm submission. Checking status…` only if checking actually occurs, then retry/unknown outcome as appropriate. For rate limits without Retry-After use `Too many attempts. Try again later.` not a fake ticking clock.

## E04 — Feedback grammar and visual tokens

Use title + consequence + next step only where useful. Examples: `Could not save changes. Your edits are still here. Try again.` (only if true); `Incorrect flag. Try again.`; `Your answer is awaiting review.`; `Could not confirm the submission. Check submission history before retrying.`; `This board is no longer available to you.`; `Could not refresh results. Showing data from 14:32.`; `Published` only after authoritative success. Do not say `Something went wrong` alone. Do not claim a draft is saved, a file scanned, a request queued or scores current without real evidence. Use plain text, specific object/action, no blaming user, no implementation prose. Neutral visual state for pending, green/check for accepted, warning for stale/uncertain, danger for failed/incorrect; negative domain verdict distinct from critical outage. Include text/icon, not color alone. Define semantic foreground/surface/border tokens for info/success/warning/danger and their on-fill colors in every theme; verify contrast for text and control outline. Compact inline feedback 12–14px, persistent banner 14px, no decorative oversized icon or full-page red background. Reserve small space where frequent flag verdicts would otherwise move input; long localized messages wrap naturally. No forced fixed height that clips important text.

## E05 — Shared components and behavior

Prefer feature-neutral building blocks (`FieldError`, `FormErrorSummary`, `InlineAlert`, `ErrorState`, `RouteErrorState`, `Toaster`, `ConnectionStatus`) and a domain-specific `SubmissionVerdict`; names are illustrative. Reuse existing primitives rather than parallel alert systems. Keep normalization independent of notification placement: request client returns a typed error, the caller with workflow context chooses the surface. No global interceptor that toasts every rejected promise. Route-level exception boundary may present safe recovery UI for unexpected render errors, but do not conflate with normal permission/load states. Keep focus in form on recoverable error; focus summary/invalid field after submit when useful, avoid moving focus on every async event. Use appropriate live regions (`status` polite by default, alert only for urgent failures) and announce one event once. Error text and actions remain readable at 320px and zoom. Successful toast never steals focus. Pending controls retain label/size, prevent duplicates, expose accessible busy state; allow cancellation only when meaningful and do not imply server cancellation if client merely aborts.

## E06 — Required verification

Use actual disposable backend fixtures for end-to-end domain behavior and authorization. Transport failures, malformed responses, offline and timeouts may be deliberately injected in isolated test runs, clearly labeled as fault injection (not proof of real successful backend behavior). Unit-test normalization of known and unknown codes, field mapping, unsafe message suppression, Retry-After parsing, canceled requests and single-flight refresh. E2E: wrong/accepted flag, lost response after accepted flag, invalid form, save 409, expired session with dirty form, 403 after access revoked, 404 deleted task, attachment 413/415 where supported, 429 with/without Retry-After, network error, 5xx, retry, stale scoreboard, local section failure, partial bulk failure. Assert preserved input, no false success, exactly one visible primary feedback, no secret echo, no duplicate side effects, actual recovery, and keyboard announcements. Capture both themes and phone/desktop examples; include in component specimen and REDESIGN_V3_REPORT.md with E IDs.
