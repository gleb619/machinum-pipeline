# T470 — refactor(studio): EditorPane watch removal (load lifecycle, emits, autosave)

## Keywords


Keywords: EditorPane.vue, watchEffect, declared, onActivated, KeepAlive, dirty-change, scheduleAutosave, loadGraph, footer

## Goal

S4+S5 (policy §Migration S4/S5): remove all eight watchers from `EditorPane.vue` — load the source
and graph on `onMounted`/`onActivated`, drop the dead `active` prop branch, emit `dirty-change` at
the mutation sites, schedule autosave from `onEditorChange`, and derive the footer with `computed`.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] S4: `reload(declared)` owns source/graph loading and resets save errors/cursor/cache; called
      from `onMounted` + `onActivated`; delete the `declared` and `[declared, active, needsFetch]`
      watchers and the unused `active` prop (App passes `:active="true"` unconditionally).
- [ ] S5: `emit('dirty-change')` at edit/save/load mutations; `scheduleAutosave()` from
      `onEditorChange`; autosave mode read at fire time instead of watched; footer fields as
      `computed`; delete `watchEffect`, `watch(dirty)`, `watch(text)`, `watch(autosave)`.
- [ ] Keep `// vue-watch-allow:` only for the async Monaco handle (`revealLine`).
- [ ] Tests: tab switch keeps buffer/scroll (KeepAlive); dirty marker emits once per transition;
      autosave modes fire on edit/blur/success; footer updates; backgrounded tab does not refetch.

## Done when

- `grep -n "watch(" packages/components/src/panes/EditorPane.vue` shows at most the allowlisted
  Monaco ref watcher; the EditorPane/pane suite is green, and `pnpm lint:vue-watch` file counts
  dropped accordingly.
<!-- provenance: row=e6c811ee6525 -->
