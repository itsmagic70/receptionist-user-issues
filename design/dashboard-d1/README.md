# Dashboard visual style: D1 theme (light + dark)

CSS-only visual style for the logged-in dashboard (`/v2/`). It is applied consistently across every dashboard page.

- `theme-D1.css`: the D1 theme. Light mode is the default; dark mode is included in the same file and is scoped to `html.dark`, which is set by the live theme switch from #12.
- `theme-D1-dark.css`: identical copy of `theme-D1.css`, kept under this name for clarity. Load **one** of the two files, not both.
- `mockup-*.png`: mockups of Overview, Business hours, Conversations, Calendar and Settings with the theme applied (fictional demo data). The stat cards in these mockups are **not** links.
- `current-*.png`: the current live dashboard (snapshot of 8 Dec 2026, 18:35) for before/after comparison.
- `crop-D1-setup-*.png`: setup card and top-bar theme toggle. `crop-D1-stats-*.png`: overview stat cards (mobile).

Implementation: load the file **after** `v2.css`. It only overrides styles. It does not move, add, remove or rename buttons, links, fields or nav items, and it does not change copy, order or interactions.

Alternative considered: D2 (same light tints, but with more colour structure and filled icons). D1 was chosen: white surfaces in the A style and outlined Material Symbols icons.

Icons: Material Symbols (Apache 2.0), embedded as inline SVG. Font: Roboto (OFL), to be self-hosted.
