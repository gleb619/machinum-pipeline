# Colours — decisions and ramp

> Part of [the colour contract](../colors.md).

## 1. Decisions (locked)

| Decision | Value |
|---|---|
| Class names | stock Tailwind forever (`bg-gray-50`, `text-blue-400`, `shadow-md`) |
| Value source | SCSS functions in `packages/components/src/styles/_palette.scss` |
| Runtime form | CSS variables (`--gray-50: 247 243 236`) in `tokens.scss` |
| Theme order | **light is the default**; dark is a first-class second theme |
| Theme switch | `html[data-theme='dark']`; no `prefers-color-scheme` unless `data-theme='auto'` |
| Dark variants | none — tokens flip value, components keep one class string |
| VS Code webview | exception: colours follow `--vscode-*`, shadows are flat (§8) |
| Ramp meaning | steps are **roles**, not literal lightness (§3) |
| State signal | glyph + uppercase label + colour, never colour alone |
| Dim text | ≥ 4.5:1; 3:1 is allowed only for non-text UI (borders, dots) |

## 2. Palette direction for a book-processing ETL

The product is a long-session reading/writing tool with machine status on top: books are the subject, runs are the
noise. That argues for paper-and-ink neutrals (lower glare than pure white, warmer than a code editor's cool grey)
and **one** quiet accent; status colours are the only loud pixels. Three candidates:

| Option | Neutrals | Accent | Reads as | Risk |
|---|---|---|---|---|
| **Folio** (recommended) | warm paper `#f7f3ec` / ink `#1f1b16` | verdigris `#1f5f5b` | library, archival, calm | teal can look clinical if oversaturated — keep it deep and matte |
| Vellum | cool ivory `#f6f5f1` / graphite `#232323` | oxblood `#7d2e35` | editorial, classic print | accent sits too close to `failed` red |
| Midnight Library | indigo-slate `#171a24` / `#e8e6f0` | brass `#a9772f` | late-night reading room | weak as a **light** default; brass needs dark to glow |

Chosen: **Folio**. Verdigris is far enough from the run green and the fail red, warm neutrals separate the admin UI
from the code editor, and the palette survives both themes from the same anchors.

**Typography decision.** Serif is brand-level only: app wordmark, document/marketing headings, empty-state titles.
Every dense surface — toolbar, tabs, sidebar, panels, tables, buttons, event log — is sans. Ids, URIs and counts
are mono. System stacks only (`Georgia`/`Times` for display, `ui-sans-serif` for UI, `ui-monospace` for ids); no
webfonts, so the VS Code webview stays offline. Never set a serif heading inside the app chrome.

### 2.1 One accent, three semantic families

- `blue-*` is the **brand/link** ramp (verdigris). The name stays `blue`; the hue does not.
- `green-*` = running / success; `yellow-*` = paused / warning; `red-*` = failed / destructive.
- `gray-*` = everything structural. Large areas use `gray-50/100/200`; text uses `gray-900/700/600/500`.
- Buttons are solid signals with `text-gray-50` on top (paper text in light, ink text in dark — the token flips, so
  contrast holds in both). Hover uses `opacity-90`, not another shade.
- Never tint a whole panel with a state colour; use a 2 px bar, a dot, or a badge.

## 3. The ramp is a role scale

Tailwind numbers normally mean lightness. Here they mean **role**, stable across themes; in dark the physical
lightness inverts. This is what lets one class string serve both themes with no `dark:`.

| Step | Role | Light value | Dark value |
|---|---|---|---|
| `gray-50` | page background | `#f7f3ec` | `#14120f` |
| `gray-100` | surface (card, tab, sidebar) | `#fffdf8` | `#1c1916` |
| `gray-200` | raised (popover, hover row) | `#f2ece1` | `#26221d` |
| `gray-300` | separator border | `#ded4c5` | `#3a332b` |
| `gray-400` | control border / strong edge | `#8f8070` | `#756857` |
| `gray-500` | dim text (paths, timestamps) | `#756a5c` | `#9a8e7f` |
| `gray-600` | muted text (inactive tabs, pending) | `#6b6157` | `#b3a897` |
| `gray-700` | secondary text | `#514a42` | `#cfc5b6` |
| `gray-800` | strong secondary / icon | `#3a342d` | `#e3dbcf` |
| `gray-900` | primary text | `#1f1b16` | `#f2ece1` |
| `gray-950` | maximum emphasis / on-signal | `#0f0d0a` | `#fbf7f0` |

Accent ramps use the same role idea: `50–300` are tinted fills, `400` is the signal colour (text/border/dot), `500`
and up are deeper variants for fills and pressed states. `400` is the only step components should use for status text.

| Family | 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `blue` light | #f2f5f5 | #e9efef | #d7e2e1 | #c0d2d1 | **#1f5f5b** | #1b5450 | #184845 | #143d3a | #10312f | #0c2624 | #091b19 |
| `blue` dark | #16201d | #172824 | #19322f | #1a3d3a | **#6fb3ad** | #50827f | #3a726f | #1f5f5b | #1a514d | #164442 | #133937 |
| `green` light | #f3f7f4 | #eaf2ed | #dae8df | #c5dbce | **#2f7d4f** | #296e46 | #245f3c | #1e5033 | #184129 | #133220 | #0d2316 |
| `green` dark | #19251b | #1c3021 | #1f3f2a | #234e33 | **#61b97f** | #5d9a76 | #488d64 | #2f7d4f | #286a43 | #225a39 | #1c4b2f |
| `yellow` light | #f9f6f1 | #f5efe7 | #ece3d4 | #e2d3bc | **#97610f** | #85550d | #734a0b | #613e0a | #4f3208 | #3c2706 | #2a1b04 |
| `yellow` dark | #2c200f | #39280f | #4b330f | #5d3e0f | **#d9a441** | #ae8444 | #a3742c | #97610f | #80520d | #6d460b | #5b3a09 |
| `red` light | #faf3f3 | #f6ebea | #efdcda | #e6c8c6 | **#a63a32** | #92332c | #7e2c26 | #6a2520 | #561e1a | #421714 | #2e100e |
| `red` dark | #2e1915 | #3d1d19 | #51231e | #662823 | **#e0736a** | #ba655f | #b1524b | #a63a32 | #8d312a | #782a24 | #64231e |
