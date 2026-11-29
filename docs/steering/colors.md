# Colour, shadow and theme contract (web + TUI)

Audience: anyone touching `packages/components/`, `packages/tui/`, `packages/vscode/` or the Tailwind config.
Rule: **stock Tailwind class names stay, values are ours — permanently.** No `mt-*` palette, no shade rename, no
second naming scheme, no `dark:` variants. The palette is written once in SCSS, emitted as CSS variables, and mapped
onto the stock `gray/blue/green/yellow/red` ramps in `tailwind.config.js`.

Live preview: [colors-preview.html](colors-preview.html) — light and dark, tokens, ramps, product mock, shadows.
Status: **accepted** (2026-11-19): Folio palette, light-first. Implementation pending — see §10.

UI control: **Settings → Appearance** (rail Settings icon) flips `html[data-theme]` and stores the choice in
`localStorage['mt-theme']`; dark is applied before first paint, so a dark reload never flashes light.

## Sections

- [ramps](colors/ramps.md) — locked decisions, palette direction, the role scale
- [tokens](colors/tokens.md) — SCSS source and Tailwind mapping
- [themes](colors/themes.md) — shadows, state colours, VS Code exception
- [checklist](colors/checklist.md) — contrast/accessibility, migration checklist, decisions
