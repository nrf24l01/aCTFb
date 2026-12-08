# Industrial design system

## Direction

Quiet, dense, precision-built technical product. Industrial is muted graphite/olive, not military cosplay or neon hacker aesthetic. Content is the visual identity: structured tasks, crisp typography, legible data. Use shared shadcn-vue / Reka primitives, Lucide for meaningful icons, Vue 3 / Tailwind v4. Do not introduce a second component library or copy a reference implementation wholesale.

## Theme contract

Industrial is the first default theme. Define a registry of named themes (id, label, color scheme, token stylesheet), separate semantic and domain tokens from concrete colors. Use data-theme on the document root, validated theme IDs, robust default and accessible theme picker. Resolve initial theme before paint when feasible; avoid hydration/flash issues. Save only preference IDs, not user-provided arbitrary CSS. Local preference is enough initially; deployment default and cross-device preference are separate contract work if absent. Board branding is optional future work, must not bypass contrast checks. Provide a second complete test theme (Graphite or a neutral light fixture) to prove no hardcoded colors; production availability is optional pending approval. No theme-specific layout or duplicate components. Charts, Markdown, code highlighting, editor, focus, selection, SVG icons and portals must respect active theme. Ensure iframe integration boundaries remain intact.

### Industrial seed tokens

| Semantic role | Value |
|---|---|
| canvas/background | #141614 |
| navigation | #1c1f1b |
| card/surface | #20241f |
| popover/elevated | #292e27 |
| decorative divider | #373c35 |
| control border | #727d69 |
| hover/selected neutral | #343d2d |
| foreground | #e4e6df |
| secondary text | #b5bcaf |
| muted text | #969e90 |
| primary | #c1d69b |
| primary foreground | #141614 |
| success | #8ebe8d |
| warning | #d6b77c |
| destructive | #db9390 |
| info | #9db9ca |
| special | #c9a8d7 |
| solved surface | #202a20 |
| solved border decorative | #394d35 |
| solved text | #a8b7a1 |
| own scoreboard row | #293528 |
| focus ring | #c1d69b |

Seed values are starting points, not proof of WCAG compliance. Use strong control boundaries where necessary, not the decorative divider. Check every rendered pair for contrast including hover, selected, focus, disabled (where applicable), chart legends and code. Semantic roles should include foreground pairs, status foreground/background/border, link, selection and chart series. Status colors and primary action color have distinct roles even if related hues.

Illustrative CSS (adapt to actual token file and shadcn config):

```css
[data-theme="industrial"] {
  color-scheme: dark;
  --background: #141614;
  --foreground: #e4e6df;
  --card: #20241f;
  --card-foreground: #e4e6df;
  --popover: #292e27;
  --popover-foreground: #e4e6df;
  --primary: #c1d69b;
  --primary-foreground: #141614;
  --secondary: #292e27;
  --secondary-foreground: #e4e6df;
  --muted: #292e27;
  --muted-foreground: #969e90;
  --border: #373c35;
  --input: #727d69;
  --ring: #c1d69b;
  --success: #8ebe8d;
  --warning: #d6b77c;
  --destructive: #db9390;
  --info: #9db9ca;
  --challenge-solved-bg: #202a20;
  --challenge-solved-border: #394d35;
  --challenge-solved-text: #a8b7a1;
  --scoreboard-self-bg: #293528;
  --radius: 0.375rem;
}
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-card: var(--card);
  --color-border: var(--border);
  --color-success: var(--success);
}
```

This is not a full drop-in theme. Map all existing shadcn tokens and verify installed Tailwind syntax; do not delete tokens consumed by features. Feature code must use semantic classes, not raw green/lime/rose/hex classes. Permit fixed colors only in theme definitions, test fixtures or genuinely user-provided content, with documented exceptions.

## Type and geometry

IBM Plex Sans for UI and reading; IBM Plex Mono for commands, code, IPs, flags, identifiers, logs and YAML. Self-host or reuse licensed assets with appropriate fallbacks; verify Cyrillic. No monospace for paragraphs, nav or general tables. Tabular numerals for ranks/points/time. Optional condensed font is not required.

| Role | Size / line-height | Weight |
|---|---|---|
| Main page heading | 28–32 / 36–40 | 600 |
| Module/category section | 18–22 / 26–28 | 600 |
| Task tile title | 14–16 / 20–22 | 500–600 |
| Markdown body | 16 / 25–27 | 400 |
| Standard UI | 14 / 20 | 400–500 |
| Secondary data | 12–13 / 18 | 400 |
| Technical code | 13–14 / 20 | 400 |

Use a 4px spacing scale: 4,8,12,16,20,24,32,40,48. Desktop horizontal padding 24–32, narrow 16. Dense table row 40–48px, regular 44–52px. Standard controls 36–40px, touch controls target 44–48px. Radius 4–6px generally; dialogs up to 8px; table rows square. Keep shapes deliberate, no excessive pills. Use thin separators and spacing instead of boxes around every group. Avoid wide lines of Markdown; target 65–85 characters for prose, allow contained horizontal scroll for code and large tables.

## Component rules

| Component | Required behavior |
|---|---|
| Button | primary, secondary, ghost, destructive semantics; one primary per local action group; pending disables duplicate submission without layout jump |
| Icon button | accessible name and tooltip when useful; no unlabeled destructive control |
| Input | label, helper only if needed, field-specific server validation, focus, disabled and pending states |
| Badge | genuinely important state, text plus icon/shape if color conveys meaning; no badge for every field |
| Tile | clickable semantic link/button, title, score, status, focus outline; no nested interactive controls |
| Dialog/sheet | focus trap only when modal, restore focus, escape semantics, no accidental destructive action |
| Table | aligned numeric columns, readable headers, sticky where useful, local scroll rather than page overflow |
| Toast | supplemental confirmation/error; critical feedback also inline and accessible |
| Empty state | plain language, relevant next action, not decorative empty card or generic illustration |
| Loading | geometry-preserving skeleton/indicator, no flashing during ordinary refetch |
| Markdown | existing safe renderer, prose styles, code scroll, attachments/links, keyboard accessible |

## Responsive composition

Treat widths as available content/container space rather than device names. Test 320, 390, 768, 1024, 1440, 1920 CSS px plus browser split window. Main participant grid: CSS grid auto-fill/minmax with ~180–220px minimum, max useful width per tile ~260px if layout permits; 1–2 columns on phones, 3–4 mid widths, 4–6 typical desktop. No horizontal page scroll. Full-width scoreboard and editor where data requires it; readable prose constrained separately. Do not add decoration to fill ultrawide space.

Use reduced-motion preferences. Avoid transitions that move selected tiles or scroll position. Status feedback <= subtle 100–180ms transition if useful. No gradients, ambient glow, glassmorphism, gratuitous shadows, icon-per-heading, decorative charts, or oversized marketing hero inside working screens.
