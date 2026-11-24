# Colours — shadows, state colours, VS Code

> Part of [the colour contract](../colors.md).

## 6. Shadows: an SCSS function, not a hand-written scale

Elevation is theme-dependent (warm ink shadow in light, deep black in dark), so the scale is generated:

```scss
@use 'sass:map';

@function elevation($level, $theme) {
  $ink: if($theme == light, #3b2f22, #000000);
  $spec: map.get((
    sm: (1, 2, 0.10, 0.55), md: (2, 6, 0.12, 0.60),
    lg: (12, 32, 0.18, 0.00), xl: (24, 64, 0.22, 0.00),
  ), $level);
  @return 0 nth($spec, 1) * 1px nth($spec, 2) * 1px rgba($ink, nth($spec, 3)),
    inset 0 1px 0 rgba(#fff, nth($spec, 4));
}
```

| Class | Use | Light | Dark |
|---|---|---|---|
| `shadow-sm` | rows, inputs | `0 1px 2px rgba(59,47,34,.10)` + white inset | `0 1px 2px rgba(0,0,0,.55)` + white 4 % inset |
| `shadow-md` | cards, active tab | `0 2px 6px -1px rgba(59,47,34,.12)` | `0 2px 6px -1px rgba(0,0,0,.60)` |
| `shadow-lg` | popovers, tab overflow | `0 12px 32px -8px rgba(59,47,34,.18)` | `0 12px 32px -8px rgba(0,0,0,.70)` |
| `shadow-xl` | modals only | `0 24px 64px -12px rgba(59,47,34,.22)` | `0 24px 64px -12px rgba(0,0,0,.80)` |
| `shadow-focus` | focus ring | `0 0 0 2px page, 0 0 0 4px blue-400/70` | same |

Rules: one shadow per element; never stack a decorative `box-shadow`; rows get `sm`, not `md`; VS Code webview sets
all shadows to `none` and separates with borders.

## 7. State colours

One helper per skin (`stateColor()` in web, `state()` in TUI). The glyph and the uppercase label are mandatory.

| State | Web class | Light | Dark | Dot | TUI (ANSI) | VS Code |
|---|---|---|---|---|---|---|
| `running` | `text-green-400` | #2f7d4f | #61b97f | `●` | bright green `92` | `--vscode-charts-green` |
| `paused` | `text-yellow-400` | #97610f | #d9a441 | `⏸` | bright yellow `93` | `--vscode-charts-yellow` |
| `done` | `text-blue-400` | #1f5f5b | #6fb3ad | `✓` | bright cyan `96` | `--vscode-charts-blue` |
| `failed` | `text-red-400` | #a63a32 | #e0736a | `✕` | bright red `91` | `--vscode-errorForeground` |
| `pending` / other | `text-gray-600` | dim | dim | `○` | bright black `90` | `--vscode-descriptionForeground` |

TUI: page/panel = terminal default, separators = `90`, dim = `90`, link = `94` + underline, focus = reverse video.
Honour `NO_COLOR` (keep glyph + label, drop SGR).

## 8. VS Code is the exception

The webview does not use Folio. It inherits the editor theme so the panel never fights the editor:

| Role | Source |
|---|---|
| page / surface / raised | `--vscode-editor-background` / `--vscode-sideBar-background` / `--vscode-editorWidget-background` |
| border | `--vscode-panel-border` |
| text / muted / dim | `--vscode-editor-foreground` / `--vscode-descriptionForeground` / `--vscode-disabledForeground` |
| link / focus | `--vscode-textLink-foreground` / `--vscode-focusBorder` |
| state | `--vscode-charts-*`, `--vscode-errorForeground`, `--vscode-descriptionForeground` |
| shadows | `none` — borders only |

`--vscode-*` values are hex, while Tailwind expects triplets. The host bridge (`theme-bridge.ts`) reads them with
`getComputedStyle`, converts to `R G B`, writes the stock `--gray-*`/`--blue-*` variables on the webview root, and
re-runs on theme change. The Tailwind classes stay identical in both hosts; only the values differ.

## 9. Contrast and accessibility

Measured on the generated values (WCAG 2.1):

| Pair | Light | Dark | Rule |
|---|---|---|---|
| `gray-900` on `gray-50` (body) | 15.5:1 | 15.9:1 | ≥ 4.5 |
| `gray-700` on `gray-100` (secondary) | 6.1:1 | 10.3:1 | ≥ 4.5 |
| `gray-600` on `gray-100` (muted) | 5.9:1 | 7.5:1 | ≥ 4.5 |
| `gray-500` on `gray-50` (dim) | 4.8:1 | 5.8:1 | ≥ 4.5 |
| `gray-400` on `gray-100` (control edge) | 3.8:1 | 3.2:1 | ≥ 3 |
| `green-400` on `gray-50` | 4.6:1 | 7.8:1 | ≥ 4.5 |
| `yellow-400` on `gray-50` | 4.7:1 | 8.3:1 | ≥ 4.5 |
| `red-400` on `gray-50` | 5.8:1 | 6.1:1 | ≥ 4.5 |
| `blue-400` on `gray-50` (link) | 6.7:1 | 7.8:1 | ≥ 4.5 |
| `gray-50` text on `green-400` (solid button) | 4.6:1 | 7.8:1 | ≥ 4.5 |

- **Dim decision:** `gray-500` stays at 4.5:1 in both themes. 3:1 is allowed only for non-text UI (separators,
  dots, disabled glyphs). Do not use `gray-500` for body copy.
- `gray-300` separators are decorative and may be < 3:1; anything that is a *control* boundary uses `gray-400`.
- State is never colour-only: dot + uppercase label + colour in every skin.
- Focus is always visible (`shadow-focus` or `ring-2 ring-blue-400 ring-offset-2 ring-offset-gray-50`);
  `focus:outline-none` without a replacement is a bug.
- `prefers-reduced-motion: reduce` disables width/splitter/tab transitions.
- Check at 200 % zoom, 80×24 TUI, and with a contrast checker before merge.
