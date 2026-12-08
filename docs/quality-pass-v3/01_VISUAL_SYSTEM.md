# 01 — Industrial visual system: rebuild the execution

## V01 — Palette: neutral structure, selective olive

The new UI is visibly too uniform: dark olive fields, secondary buttons, selected tabs and task cards share visual weight. Keep the identity, reduce the green tint in structural surfaces. Proposed starting values, tune against actual rendered screenshots and contrast; values are not a claim about existing implementation.

| Semantic role | Industrial candidate |
|---|---|
| canvas | #141614 |
| navigation | #191C18 |
| surface | #20231F |
| elevated | #282C26 |
| field | #171A17 |
| separator | #343B32 |
| control outline | #737D6C |
| foreground | #E9EDE5 |
| secondary text | #B9C1B5 |
| muted text | #A0AA9B |
| accent | #C1D69B |
| on accent | #141614 |
| selected surface | #303A2B |
| success | #8EBE8D |
| success surface | #202B20 |
| warning | #D6B77C |
| danger | #DB9390 |
| info | #9DB9CA |
| focus | #C1D69B |

Check real foreground/background combinations. Do not assume a decorative separator is sufficient to identify an input. An outline or fill that identifies an enabled control must meet applicable non-text contrast. Keep subtle borders for purely decorative separation. Distinguish selected, hover, pressed, disabled, focus, pending and error. Selected and keyboard-focused are NOT the same. Never remove keyboard-visible focus to make screenshots look clean.

Use three layers: theme primitives -> semantic CSS vars -> narrowly scoped domain tokens (challenge, submission, matrix). Preserve current shadcn-vue mappings (`background`, `foreground`, `primary`, `secondary`, `muted`, `border`, `input`, `ring`, `destructive`, popover, card, chart, sidebar etc). All themes must define all required roles. No `bg-green-*`, inline HEX, arbitrary color utilities or theme-specific branches in feature views. Chart and syntax colors also theme-aware. Theme switch must persist validated preference, avoid initial flash, and not change layout. Existing Graphite must work. Light/branding not required for this pass; do not create a theme editor or expand backend without need.

## V02 — Typography

Keep IBM Plex Sans and IBM Plex Mono if verified in current checkout. No third font unless a demonstrated need. Self-host existing licensed font assets; ensure Cyrillic, Latin, fallback, sensible weights 400/500/600. Use font-variant-numeric: tabular-nums for points and ranks. Mono only code, flags, connection strings, hashes, raw logs, YAML; not participant reports or UI labels.

| Role | size/line-height px | weight |
|---|---|---|
| Public hero (only home) | 36/43 desktop, 30/36 phone | 600 |
| Module / board title | 28/34 desktop, 24/30 phone | 600 |
| Task detail title | 26/32, 24/30 phone | 600 |
| Admin page title | 24/30 | 600 |
| Category / section | 18/24 | 600 |
| Task tile | 14/20 or 15/20 | 500–600 |
| Points on tile | 16/20 | 600 |
| Body / task prose | 16/25 | 400 |
| Controls, tables, nav | 14/20 | 400–500 |
| Secondary metadata | 12–13/18 | 400 |
| Technical code | 13–14/20–22 | 400 |

Do not make labels all uppercase by default. Use meaningful hierarchy, one H1, ordered headings. Body line length target 60–80 characters; prose max 72–80ch, not a cap on code or matrix. Long titles wrap; no information loss at 200% zoom.

## V03 — Layout rhythm

Use 4/8/12/16/20/24/32/40/48 px spacing scale. Standard page padding 24 desktop / 16 mobile; dense toolbars 8–12 px; major sections 24–32. Use spacing and typography before borders. Remove gratuitous full-width rules and nested bordered panels. Do not artificially fill empty screens. Constrain forms and simple lists; let grids and matrix use available width. Three layout primitives: reading/form, full-width workspace, compact table. No universal max-width or universal full-width.

## V04 — Controls (must implement in primitives and prove with a component specimen)

- Primary: solid accent with dark text, 36–40px desktop, 44px touch; one primary per local action group. Submit/Save/Create only when logically primary. Pending state keeps size and prevents double submission.
- Secondary: neutral surface with distinct outline or low-emphasis fill; ghost for rare secondary actions. Remove olive backgrounds from generic inputs and secondary actions. Links visually identifiable; do not disguise every link as button.
- Input: dark inset neutral, 36–40px desktop, 44px touch, visible label, search icon where useful, clear action only when needed. Error message near field; preserve input on validation failure. Placeholder is not label. Use textarea for long response.
- Icon buttons: 16–20px icon, hit area 32–36 desktop and 44 mobile; actual accessible name, tooltip for ambiguous actions; visible focus. Use actual text for non-obvious main actions. Menus keyboard-operable, close on Escape, return focus.
- Tables: header 36–40, typical row 44–52, numeric columns right aligned, subtle separators or alternating surface only if needed. No stacked buttons. Action menu last column, name link as open action. Long names may grow rows, no forced clip. Multi-select only if safe real bulk contract exists.
- Badges: only compact semantic state or a necessary categorical signal. No badge for every enum. Label + icon for critical states, never color alone. No permanent decorative icon blocks. No gradient, glow, faux terminal, faux glass, ornamental grids, marketing slogans, random metrics.
- Empty state: concise sentence, optional next action only when valid. No huge dashed container for zero submissions. Distinguish empty, filtered-empty, unauthorized, unavailable, error, loading. Skeleton matches final shape; no global Refresh habit.
- Forms: clear labels, compact contextual help, inline validation; important server errors and unsaved state remain visible. Distinguish read-only from disabled; secrets never returned or printed. Respect API validation limits, expose help when useful or invalid rather than backend boilerplate.
- Radius 4–6px for controls and tiles, 8px dialog if needed, zero for table rows. Subtle overlays only for layering. No dramatic hover scaling. Reduced-motion support.

## V05 — Component inventory / anti-AI audit

Inspect existing primitives first. Reuse shared Button, Input, Select, DropdownMenu, Dialog, Sheet, Tabs, Table, status, skeleton, Markdown renderer/editor; add purpose-built ModuleToolbar, ChallengeTile, TaskDialog, TaskDetailContent, TaskComposer, BoardSwitcher, AccountMenu, dense Studio row, scoreboard matrix only if needed. Prefer feature-owned composition, not universal mega-components. Explicitly delete conflicting old styles, repeated PageHeader lines, duplicated navigational labels, unused classes and arbitrary width hacks. Do not merely add more wrappers. Produce a specimen showing normal/hover/focus/disabled/error and both themes, 320/1024/1440 viewport examples. Check the actual screenshots, not only CSS names.
