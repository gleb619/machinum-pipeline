# T612 — feat(studio): persist Pipelines tree expansion and search unloaded folders

## Keywords

Keywords: packages/components/src/shell/SidebarPipelinesTree.vue, fsTree, filter, localStorage, project switch

## Goal

The Pipelines tree keeps expansion in component state only. A remount loses it, a project switch
can reuse stale rows, and the filter sees only already loaded directories. Persist expansion per
project and let the filter discover matching children within a bounded budget.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h30m
Estimated: 22m30s

## Steps

- [ ] Add failing tests: expand `chapters/schema`, remount the tree, and assert `schema` is still expanded.
- [ ] Add failing tests: switch from project A to project B and assert no A-only row survives; filter `chapter3` loads `chapters/normalized` and `chapters/ru` children without expanding unrelated folders.
- [ ] Read the project identity from `lib/project.ts`; persist expanded paths under `localStorage['mt-pipelines-tree:<projectId>']` with a 200-path cap.
- [ ] Implement a bounded discovery walk for an active filter: load depth-1 children for at most 50 matching directories, sequentially, and cancel on filter change.
- [ ] Clear cached children and expansion when the project identity changes; keep the current root and auto-expanded pipeline roots.
- [ ] Add a loading indicator and a `filter stopped at 50 folders` note when the budget is reached.
- [ ] Update `docs/steering/layout/studio.md` section 10.2 and `docs/steering/webui/fs-explorer.md`.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/shell/SidebarPipelinesTree.test.ts src/shell/Sidebar.test.ts src/App.chrome.test.ts` exits 0.
- Expansion survives a remount, and a project switch shows only the new project rows.
- `pnpm lint && pnpm typecheck` exit 0.

<!-- provenance: row=3603cbe588dc -->
