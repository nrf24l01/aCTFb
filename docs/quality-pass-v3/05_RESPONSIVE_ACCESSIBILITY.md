# 05 — Responsive, accessibility and interaction gates

Use CSS viewport widths, not physical monitor size or DPR. Test 320×812, 390×844, 768×900, 1024×768, 1280×800, 1440×900, 1920×1080, 2560×1440, 3840×2160 plus 200% zoom and narrow browser beside IDE/Burp. Preserve scroll/focus while resizing. Do not equate no document overflow with usability. Capture viewport and full page where useful; inspect actual visible actions, density, clipping, touch controls and reading line length.

| Surface | Phone | 768–1024 | >=1440 | 4K |
|---|---|---|---|---|
| Shell | compact context + menu | collapse secondary links | horizontal, no duplicate hamburger | same fixed height |
| Module | compact grid/list + scrollable category nav | adaptive grid | 4–6 columns for typical titles | capped tile widths; use more columns |
| FLAG task | full-screen dialog, safe areas | near-full-width dialog | centered ~680–800px | same readable max width |
| Long report | focused full page | focused full page | readable editor workspace | cap prose, expand useful editor |
| Studio | list rows, module picker | compact table/list | dense master/detail | use useful width |
| Scoreboard | rank default / scroll matrix | scoped matrix | full matrix | wide matrix, bounded row widths |
| Forms | single column | single or two if fits | readable max width | same max width |

## Accessibility
Target WCAG 2.2 AA, not a certification. Measure actual rendered colors in both themes; text >=4.5:1 normal, >=3:1 qualifying large text, applicable non-text control boundaries and focus >=3:1. Touch target design 44×44 preferred, at least applicable 24×24 WCAG rule with exceptions; desktop density does not override focus and target usability. Never rely on color alone for solve/review status. Keyboard tab order, Enter/Space semantics, Escape, menus, visible focus, modal trap + return, no trap in standalone page, meaningful names for icon-only buttons. Native anchors for navigation and buttons for actions. One H1 per page/dialog as appropriate, structured headings, labels and associated errors, aria-live for async verdict without excessive repetition, table headers/scope. Screen reader smoke test, automated axe on representative states; document remaining failures. Reflow 320 CSS px except legitimate two-dimensional content like matrix or code, which scrolls within its own named region. Reduced motion, no hover-only actions. Ensure sticky bars don't obscure focus or anchors. Mobile virtual keyboard must not cover Submit/Close or prevent scrolling. Verify native browser Back/Forward, new-tab link, no popups, deep links, refresh and focus restoration.

## Long sessions and correctness
80/150-task module: preserve filters, sort, category, scroll on modal open/close, browser history and return from standalone. Submit update only affected task/progress; no full grid reset; validate race between tabs and logout. Respect authorization on every fetch, avoid cross-account caches, clear sensitive in-memory draft on logout. No saved flags/answers in URLs, localStorage, screenshots or logs. Capture offline, retry, pending, accepted, wrong, locked, revoked, empty, long text and file states using actual backend fixtures; do not mock successful production state. Test 10 repeated modal cycles and category jumps by keyboard and touch, no focus loss or layout shift. Measure actual interactions, report environment and method; no fabricated performance metrics.
