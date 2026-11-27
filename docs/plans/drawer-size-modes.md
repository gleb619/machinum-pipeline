# Drawer size modes (sm / md / xl)

Status: landed (wave 1) — shared primitives in `@mt/components`.
Tasks: user request "every drawer gets 3 size modes; xl = half screen".

## Goal

Every right-hand drawer exposes a compact header toggle that cycles **sm → md → xl → sm**.
`xl` is genuinely half the viewport (`w-1/2`) on wide screens; `max-w-[94vw]` keeps all modes
inside the viewport and `min-w-[560px]` keeps `xl` usable on mid-size windows.

The choice is a **per-drawer preference**, persisted in `localStorage` under
`mt-drawer-size:<kind>`, so reopening the same drawer keeps its last width. There is no server
setting (drawer width is local UI state; unlike `settings.ui` it does not need to sync across
machines).

## Contract (wave-2/3 reuse)

`packages/components/src/lib/drawer-size.ts`

```ts
export type DrawerSize = 'sm' | 'md' | 'xl'

export const DRAWER_SIZE_ORDER: readonly DrawerSize[] // ['sm','md','xl']
export const DRAWER_WIDTH_CLASS: Readonly<Record<DrawerSize, string>>
// sm: 'w-[360px] max-w-[94vw]'
// md: 'w-[480px] max-w-[94vw]'
// xl: 'w-1/2 min-w-[560px] max-w-[94vw]'
export const DRAWER_SIZE_LABELS: Readonly<Record<DrawerSize, string>> // S / M / XL

export function isDrawerSize(value: unknown): value is DrawerSize
export function nextDrawerSize(size: DrawerSize): DrawerSize      // sm→md→xl→sm
export function drawerSizeLabel(size: DrawerSize): string
export function readDrawerSize(kind: string, fallback?: DrawerSize): DrawerSize // default 'md'
export function writeDrawerSize(kind: string, size: DrawerSize): void

export interface DrawerSizeApi {
  size: Ref<DrawerSize>
  widthClass: ComputedRef<string>
  label: ComputedRef<string>
  cycle: () => DrawerSize
  setSize: (next: DrawerSize) => void
}
export function useDrawerSize(kind: string, fallback?: DrawerSize): DrawerSizeApi
```

Storage is guarded (`try/catch`, `typeof localStorage === 'undefined'`), so non-browser hosts and
private-mode browsers fall back to the requested/default size without throwing.

`packages/components/src/components/DrawerSizeToggle.vue`

```ts
defineProps<{ size: DrawerSize }>()
defineEmits<{ 'update:size': [size: DrawerSize] }>()
```

`data-testid="drawer-size-toggle"`, `aria-label` / `title` = `Drawer size: <size>`, renders the
short label (`S` / `M` / `XL`). Stateless: the owner persists; the toggle only emits the next mode.

### Wiring recipe (wave 2/3)

```vue
<script setup lang="ts">
import { useDrawerSize } from '../lib/drawer-size'
import DrawerSizeToggle from '../components/DrawerSizeToggle.vue'

// biome-ignore lint/correctness/noUnusedVariables: used in template
const { size, widthClass, setSize } = useDrawerSize('<kind>')
</script>

<template>
  <aside class="flex ..." :class="widthClass">
    <header class="...">
      <span>Title</span>
      <div class="flex shrink-0 items-center gap-1">
        <DrawerSizeToggle :size="size" @update:size="setSize" />
        <!-- existing close button -->
      </div>
    </header>
  </aside>
</template>
```

Replace only the fixed width class (`w-[380px]`, `w-[440px]`, `w-[480px]`, `max-w-[92vw]`,
`max-w-[94vw]`) with `:class="widthClass"`; keep backdrop, `role="dialog"`, Escape/close and all
existing test ids.

## Landed kinds (wave 1)

| Drawer | File | kind |
|---|---|---|
| Project history | `components/HistoryDrawer.vue` | `history` |
| Agent chat | `components/AgentChatPanel.vue` | `agent-chat` |
| Run inspect | `views/RunInspectDrawer.vue` | `run-inspect` |
| Run inspect pane | `panes/InspectPanel.vue` | `inspect` |

## Remaining (wave 2/3)

Same primitives, no new API:

- `panes/RunDrawer.vue` — `kind: 'run'`
- `panes/ExplainPanel.vue` — `kind: 'explain'`
- `panes/GraphRunDialog.vue` (dialog, if treated as a drawer) — `kind: 'graph-run'`
- `shell/StatusTransportModal.vue` — `kind: 'status-transport'`
- `views/RunDetailView.vue` debug drawer — `kind: 'run-detail'`
- `App.vue` host drawers — per-instance kind.

## Tests

- `lib/drawer-size.test.ts` — order/labels/width map/persistence/fallback/composable.
- `components/DrawerSizeToggle.test.ts` — emit contract and labels for all modes.
- `components/HistoryDrawer.test.ts` — md → xl (`w-1/2`) → sm → md width cycling.

## Risks

- Persisted sizes are local only: a user's `xl` does not follow them to another machine.
- `xl` on narrow viewports clamps to `94vw`; `min-w-[560px]` wins above that, so keep the drawer
  scrollable (all current drawers already are) instead of relying on width alone.
