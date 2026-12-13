# T617 — chore(lint): 3 noUnusedVariables warnings in components test files

## Keywords

Keywords: biome, noUnusedVariables, components tests

## Goal

`pnpm exec biome ci packages/components` reports three `lint/correctness/noUnusedVariables`
warnings. Each points at a helper that no test calls:

- `packages/components/src/App.actions.test.ts:109` — `activeTitle`
- `packages/components/src/App.tool-cache.test.ts:130` — `tabTitles`
- `packages/components/src/panes/EditorPane.lenses.test.ts:104` — `edit`

The helpers came from earlier test edits. A warning in the merged tree is noise for every reader of
the lint output and hides real findings. Remove each dead helper, or call it from an assertion that
belongs to the file.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 20m
Estimated: 5m2s

## Steps

- [ ] Drop the unused `activeTitle` helper in `packages/components/src/App.actions.test.ts`, or
      assert the active tab title with it in a test in that file.
- [ ] Drop the unused `tabTitles` helper in `packages/components/src/App.tool-cache.test.ts`, or
      assert the tab labels with it in a test in that file.
- [ ] Drop the unused `edit` helper in `packages/components/src/panes/EditorPane.lenses.test.ts`, or
      drive a lens edit with it in a test in that file.
- [ ] Run `pnpm exec biome ci packages/components`. The output reports no warning.
- [ ] Run `pnpm --filter=@mt/components run test`. The package tests pass.

## Done when

- `pnpm exec biome ci packages/components` exits 0 and reports no `noUnusedVariables` warning.
- `pnpm --filter=@mt/components run test` exits 0.
<!-- provenance: row=becfd3c6c9b6 -->
