# Vue emit-first policy: no `watch` in the frontend

Status: implemented by T466–T472. The gate is strict: `pnpm lint:vue-watch` fails any Vue
`watch`/`watchEffect` call without a valid `// vue-watch-allow:` pragma. The baseline ratchet was
drained and deleted by T472.

## Decision

`packages/components` is the only Vue frontend (the VS Code/chrome extensions are extension-host
TS; `@mt/webui` is a Nitro server serving the prebuilt bundle). In `packages/components/src/**`
(excluding `*.test.ts`) no new `watch`, `watchEffect`, `watchSyncEffect` or `watchPostEffect` calls.

Use, in order of preference:

1. `computed` for derived state (no side effect).
2. `emit`/props for parent↔child communication; the parent runs the reaction in its handler.
3. Store subscription/event for cross-component state: `useWorkspace({ onChange })`, the
   notification store, the UI-settings store — extend these as explicit channels instead of
   mirroring them in components.
4. Lifecycle hooks for mount/imperative sync: `onMounted`, `onActivated` (KeepAlive), `onUpdated`
   (post-render DOM), `onBeforeUnmount` (cleanup).
5. Exposed command handles for imperative children: `open()`, `close()`, `reload()`,
   `setRunOverlay()`, `scrollToStep()`, `revealLine()` via `defineExpose` + template refs.

Escape hatch: `// vue-watch-allow: <reason>` on the same or the immediately preceding line, with a
reason of at least 8 non-space characters. Only for third-party imperative APIs where a watcher is
the safe bridge (Monaco/CodeMirror, async component refs). The reason is reviewed; an unused
pragma warns.

## Rationale (evidence)

- **Ordering/staleness bugs.** T438: `App.vue` watched `activeRoute` and wrote
  `settings.ui.sidebar.panel`; on a cold load the immediate watcher short-circuited (default panel
  already equalled the route), then `uiStore.hydrate()` applied a stale persisted panel. Fixed on
  1f883a4 with a `hydrate().then(syncSidebarPanel)` patch; T467 removes both the watcher and the
  patch by deriving the panel body from `railActive`.
- **Debt:** 30 call sites in 14 files, 15 import bindings. Classes: A prop→local 5, B external
  side effect 7, C derived state 2, D cross-component/store mirror 3, E event-shaped 9,
  F lifecycle/boot ordering 4.
- **Duplicate side effects:** `NotificationHost` mirrors `lib/notifications.ts` dismissal timers;
  `EditorPane` loads the graph from two overlapping watchers (`declared` and `[declared, active,
  needsFetch]`).
- **KeepAlive traps:** `App.vue` passes `:active="true"` unconditionally, so the `!active` branch
  of EditorPane's watcher is dead; `onActivated` is the correct re-entry hook.
- **Cleanup burden:** every watcher is a teardown obligation (timers, DOM listeners, locks).
- **No enforcement today.** Biome 1.9.4 cannot ban `watch` by import name: nursery
  `noRestrictedImports` is module-granularity (`paths` accepts strings only), `noRestrictedGlobals`
  does not match imported bindings, `noRestrictedSyntax` does not exist, no GritQL/plugins.
  Biome 2.x `style.noRestrictedImports.paths.vue.importNames` can, after a major upgrade.

## Enforcement (T466)

Custom gate `scripts/lint-no-vue-watch.ts`, modeled on `scripts/lint-file-size.ts`:

- Files: `packages/components/src/**/*.{vue,ts}`; ignore `*.test.ts`, `*.d.ts`, `dist`,
  `node_modules`, `generated`.
- Detection: TS AST (`typescript` is already a dependency). Extract `<script …>…</script>` blocks
  with a line offset, parse them, collect alias-aware bindings imported from `vue`, then flag
  `CallExpression`s on those bindings (and `namespace.watch`). All 40 SFCs use `<script setup
  lang="ts">`; fall back to `@vue/compiler-sfc` only if shapes diverge.
- Pragma `// vue-watch-allow: <reason>` suppresses a site; empty/short reason is an error.
- Strict gate (T472): every call site needs a valid pragma; there is no baseline ratchet. T472
  drained and deleted `scripts/vue-watch-baseline.json` after the migration slices landed.
- CLI: `[paths…] [--json] [--staged] [--warn]`.
- Wiring: `"lint:vue-watch": "tsx scripts/lint-no-vue-watch.ts"` and add it to `pnpm lint`, which
  `pnpm ci:local` and CI already call. Tests live in `scripts/lint-no-vue-watch.test.ts` and are
  auto-collected by the root vitest config.
- Rollout: P1 ratchet (error on growth) → P2 pragma policy documented → P3 migrate slices →
  P4 (T472) drained the baseline, deleted the ratchet, and left the gate strict.
- Future: on the next Biome 2.x upgrade, replace import-name detection with
  `style.noRestrictedImports`; keep the script only for namespace calls/pragmas or retire it.

## Inventory by class

| Class | Count | Meaning |
| --- | --- | --- |
| A | 5 | prop→local reset/fetch; target: keyed instance or `open()/reload()` |
| B | 7 | external side effect; target: call at the event source, allowlist true imperative bridges |
| C | 2 | derived state; target: `computed` or store event |
| D | 3 | cross-component/store mirror; target: explicit store subscription/setter |
| E | 9 | event-shaped; target: `emit`/`open()`/parent handler |
| F | 4 | lifecycle/boot ordering; target: `onMounted`/`onActivated` + explicit setter |

## Migration slices

| Slice | Site count | Task | Scope |
| --- | --- | --- | --- |
| S1 | 1 | T467 | Sidebar body from `activeRoute`; drop panel write + hydrate patch |
| S2 | 2 | T468 | App shell: missing-run toast, Explain close via workspace `onChange` |
| S3a–c | 7 | T469 | Panels/drawers/dialog: mount load, `open()/close()`, `emit(close)` |
| S4+S5 | 7 | T470 | EditorPane: mount/`onActivated` load, dirty/autosave emits, computed footer |
| S6–S10 | 5 | T471 | Notifications TTL, GraphPane API, RunDetail mount, TabStrip, Monaco pragmas |
| L | — | T466 | Lint gate + baseline |
| Drain | — | T472 | Zero baseline, strict gate |

S4 and S5 touch the same file → one task, sequential inside it. S7 (pragmas) must land before the
baseline can shrink below its exceptions. The rest are independent after T466; T471 needs T466 for
pragma semantics.

Sites that legitimately stay under `// vue-watch-allow:`: `EditorPane` async Monaco ref
(`revealLine`), `FileCodeViewer` and `PipelineCodeEditor` `value`/`language`→`editor.setValue` and
`theme`→`monaco.editor.setTheme`, `App` project switch→transport reload, and `FileView` route-driven
`path`→async reload.

## Non-goals

- Biome 2.x upgrade (separate migration; config/formatter churn).
- TUI, CLI, server or extension code (no Vue).
- Rewriting Monaco/CodeMirror integration; pragma covers it.
- Changing the settings schema; the `sidebar.panel` boot-default semantics stay (see T465).

## Open questions

- Baseline granularity: per-file counts are line-move-proof but allow replace-one-with-one; tighten
  to per-site hashes only if abuse appears.
- Should `Settings → Default panel` remain now that the panel body follows the route (T465)?
- `const { watch } = await import('vue')` is not detected; document until needed.
