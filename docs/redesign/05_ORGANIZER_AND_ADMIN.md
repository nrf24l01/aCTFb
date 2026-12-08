# Organizer Studio and platform administration

## Board Studio

Board-scoped working shell, distinct from participant and global admin. Proposed navigation: Content, Participants/Teams, Submissions/Review, Access/Staff/Audiences, Settings. Group actual available capabilities; do not create empty fake sections. Board switcher, board lifecycle status and authorized participant-view link in header. Global admin and scoped organizer roles are not interchangeable. Route/API guards remain mandatory.

### Content workspace

```text
Board Studio / Web Security                  [View as participant] […]
Content | Participants | Reviews | Access | Settings
┌─────────────────────┬────────────────────────────────────────────────┐
│ Modules             │ Web Exploitation                  [+ New task] │
│ + New module        │ Category  Title              Points   State …│
│ ▸ Web Exploitation  │ SQLi      Basic SELECT            50    Live …│
│   Crypto            │ SQLi      Union SELECT           100   Draft …│
│   Reports           │ SSTI      Jinja2                 150    Live …│
└─────────────────────┴────────────────────────────────────────────────┘
```

Select module without huge nested tables. One primary create action for selected context. Sort/group by existing ordering/category, no silent reorder. If drag reorder is proposed, verify API and provide accessible alternative. Use actual status names mapped to concise human labels. Row primary action edit/open; publish/unpublish/files/delete in contextual menu as appropriate; no permanent red delete buttons. Batch operations only if real API and safety semantics exist. Join codes belong in Access/Registration, not permanent content sidebar. Preserve scoped edit rights and lifecycle restrictions. On phone, module selector then task list with accessible overflow menu.

### Editors

Board/module/task editing should use dedicated pages for complex forms; dialogs remain for small rename/confirmation operations. Task editor: Content, Submission/Answers, Files, Settings, Runtime if supported. Keep single draft model across sections; explicit save behavior (save changes, publish separately if contract distinguishes). Dirty navigation guard, field errors with focus to affected tab, no silent data loss on save failure. Do not implement autosave if API not designed for it. Existing shared MarkdownEditor/Tiptap Visual/Source remains one underlying Markdown string; no redundant outer Write/Preview layer. Preserve safe rendering, attachments and existing payload builder semantics. The Content tab is for title/category/description and preview only as supported; Submission tab for policy/checker/accepted answers; Settings for points, order, state and module constraints. Use searchable user pickers where currently supported. Never show write-only accepted answers after saving; blank means unchanged only if API supports that behavior. Preserve server policy defaults and validation, do not manufacture max length or null fields.

### Review workspace

Queue → selected submission → evidence/answer → decision and feedback. On wide screens use master-detail, not a long table with Accept/Reject next to unread answer. Show submitter, board/module/task, time and status when authorized. Display actual text/files safely only if approved reviewer API provides them; if absent, block verdict workflow rather than pretend evidence is shown, document minimal API gap and preserve existing capabilities without weakening authorization. File scan status and download constraints remain authoritative. Accept/reject according to actual backend rules; show feedback, reason if required, confirmation for consequential actions; refresh queue and result from server. No optimistic award. Handle concurrent review (stale state/conflict) explicitly. No disclosure of other submissions to student. On mobile queue page → review page; decision controls after readable content.

### Participants, access, settings

Participants and teams: search/filter, relevant membership, team actions only allowed. Staff roles and expiry, audiences and join codes are separate subareas; render understandable role labels, effective permissions only when useful, no raw enum wall. Preserve audit trail and expiry semantics. Do not broaden rights during create/edit, no client-side role trust. Settings groups by actual General, Access, Scheduling, Participation, Scoring/Lifecycle capabilities. Destructive operations in danger zone with clear consequence and server validation. Legacy access notice only when backend genuinely reports legacy/ambiguous state; never derive from missing optional field alone.

## Platform administration

Use persistent admin navigation for Boards, Users, Access groups, Integrations, Templates, Plugins and Site settings only if implemented and authorized. No giant grid of generic feature cards. Boards list: name, state, access, participation, relevant action; users list: identity, verified/enabled status, relevant roles, search and row actions. Separate account metadata from privileges in edit UI, preserve last-admin protections and permission checks. Access group members: selected members and search/add flow; no raw UUID input if user picker exists. Integrations: show real disabled/unsupported/forbidden/error states separately; never fake connection success or expose secrets. Templates: real immutable versions, YAML editor with diagnostics and preview/plan distinct from apply; preserve kind vs driver, allowed provider fields and runtime lifecycle. Plugins: real installation/enablement states, grants and isolated iframe contract, not arbitrary core code injection. Keep deployment settings and trust boundaries; no unrelated infrastructure redesign.

## Public/auth/profile

Public landing is concise deployment intro and available public boards; sign-in/register/reset/confirm use centered readable forms with current behavior, anti-enumeration text and clear inline validation. Show email verification messaging for actual deployment behavior; never claim an email was sent unless contract indicates it or use neutral anti-enumeration wording. Profile grouped Account, Security, Email, Appearance. Preserve password-change sign-out. Error pages distinguish denied, not-found, network failure and feature disabled without revealing unauthorized entities. Provide safe return path.
