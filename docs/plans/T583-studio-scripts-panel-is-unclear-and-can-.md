# T583 — studio: Scripts panel body must follow route + bounded fetch

## Keywords

Keywords: Sidebar.vue, panelBody, scripts, explorer, scripts-api, AbortSignal.timeout, sidebar-scripts-panel

## Goal

The Scripts panel is a real operator surface: it lists the served project's `package.json`
scripts and can start them. It is not the Runs list and must not be removed.

The reported stuck loading has two causes:
1. `Sidebar.vue` selects Explorer and Scripts branches with the persisted `panel` instead of the
   route-derived `panelBody`. Opening `#/scripts` with persisted `panel=explorer` never mounts
   `sidebar-scripts-panel`, so the title says Scripts while the body shows Explorer.
2. `listScripts()` has no fetch timeout. A stalled `/api/scripts` request leaves the loading state
   forever.

Fix both. Keep the panel, add an explicit purpose line, and preserve the standalone screen.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m45s

## Steps

- [ ] Reproduce `#/scripts` with persisted `panel=explorer`; record that `sidebar-scripts-panel` is absent.
- [ ] Use `panelBody === 'scripts'` and `panelBody === 'explorer'` in the Sidebar branch chain and the flex/scroll container condition.
- [ ] Add `script:` document tabs to `App.vue` `activeRoute` so a script document keeps Scripts lit.
- [ ] Add a bounded `listScripts()` fetch (`AbortSignal.timeout(10_000)`), abort on unmount, and show `Scripts did not answer within 10 s` with Retry.
- [ ] Add purpose copy and an explicit empty state: `This project's package.json declares no scripts.`
- [ ] Tests: cold `#/scripts` with persisted `panel=explorer`; never-settling fetch with fake timers; missing package scripts; script tab keeps the rail lit.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/shell/Sidebar.test.ts src/views/ScriptsView.test.ts src/lib/scripts-api.test.ts` exits 0 with the new cases.
- `pnpm lint:vue-watch` exits 0 without a new watch baseline entry.
- `scripts/heavy-run.sh pnpm --filter=@mt/components run typecheck` exits 0.
<!-- provenance: row=cc0b58504687 -->
