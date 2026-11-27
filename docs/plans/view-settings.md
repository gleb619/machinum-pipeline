# View settings: per-surface viewer mode, drawer sizes, memory policy

Status: phase 1 (settings plumbing) landed. UI waves 2/3 wire the surfaces.

## Goal

One durable document for how values are *displayed* and how much the shell keeps in memory, so
"Pretty / Diff / Raw" and "S / M / XL" survive reloads instead of living in bespoke
`localStorage` keys. The durable copy is `mt.json -> settings.ui`; the immediate cache is
`localStorage['mt-ui-settings']`.

## Schema (`packages/components/src/lib/ui-settings.ts`)

```ts
type ViewMode = 'pretty' | 'diff' | 'raw'
type DrawerSize = 'sm' | 'md' | 'xl'

interface UiSettings {
  // ...existing: mode, split, sidebar, editor, policies
  views?: Record<string, ViewMode>       // per-surface viewer mode
  drawerSizes?: Record<string, DrawerSize> // per-drawer width
  memory?: { keepAliveTabs: number; maxOpenTabs: number; pauseBackground: boolean }
}
```

`normalizeUiSettings()` always materializes the three blocks (the store exposes
`NormalizedUiSettings`, where they are required). Defaults:

| Field | Default | Clamp |
|---|---|---|
| `views` | `{}` (surface default `diff`) | invalid key/value dropped |
| `drawerSizes` | `{}` (kind default `md`) | invalid key/value dropped |
| `memory.keepAliveTabs` | `5` | `1..20` |
| `memory.maxOpenTabs` | `20` | `0..100` (`0` = unlimited) |
| `memory.pauseBackground` | `true` | boolean only |

Record patches are deep-merged: `set({ views: { tool: 'raw' } })` keeps every other surface,
same for `drawerSizes`. `UiSettingsPatch.memory` is partial for the same reason. A patch never
drops unknown keys inside `editor`/`policies` (unchanged behavior).

Server mirror: `packages/webui/server/routes/api/ui/settings.ts` rejects unknown modes/sizes and
non-finite memory numbers (400), clamps the two integers, and deep-merges the patch into the base
`mt.json` atomically. Imported config files stay read-only.

## Composables

### `useViewMode(surface, defaultMode = 'diff')` — `lib/view-mode.ts`

- With a provided store (`provideUiSettings`): `mode` reads `settings.views[surface]`; `setMode`
  calls `store.set({ views: { [surface]: next } })`.
- Without a provider: reads/writes `localStorage['mt-view-mode:<surface>']` (guarded).
- Invalid persisted values fall back to `defaultMode`.

### `useDrawerSize(kind, fallback = 'md')` — `lib/drawer-size.ts`

Precedence: `settings.drawerSizes[kind]` → legacy `mt-drawer-size:<kind>` → `fallback`. Persistence
goes to the store when one is provided, else the legacy key (kept so existing tests/hosts work).

## Shared component

`components/ValueViewModes.vue`

| Prop | Default | Meaning |
|---|---|---|
| `value` | — | value/exchange to render |
| `compareWith` | — | reference side for `diff` |
| `surface` | required | persistence namespace (`run-detail-debug`, `tool-run`, ...) |
| `modes` | `['pretty','diff','raw']` | offered modes; length 1 hides the selector |
| `defaultMode` | `'diff'` | mode when nothing valid is persisted |
| `modePrefix` | `'view-mode'` | button testids: `${modePrefix}-${mode}` |
| `testId` | — | wrapper testid; content is `${testId}-content` |
| `showUnchanged` | `false` | include `same` rows in diff |

Rendering: `pretty` = `JsonTreeView` (merged tree), `diff` = key-aware `diffValues` /
`diffExchange` with only changed rows (added green, removed red strike, changed amber), `raw` =
pretty-printed JSON `<pre>`. Content carries `data-view-mode`.

## Surfaces (planned wiring)

| Surface | Mode set |
|---|---|
| `run-detail-debug` | diff only (step summary) |
| `run-step-details` | pretty / diff / raw |
| `tool-run` | pretty / diff / raw |
| `run-inspect` | pretty / raw |

## Migration

- `mt-drawer-size:<kind>` stays readable; on the first `setSize` with a provider the value moves
  into `drawerSizes[kind]` (the legacy key is then ignored, not deleted).
- No migration for `views`: the key is new, so the default (`diff`) applies.
- `mt-ui-settings` documents without the new blocks normalize to the defaults above; no version
  bump and no write-back until the first `set`.
