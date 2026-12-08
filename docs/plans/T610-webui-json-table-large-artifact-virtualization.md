# T610 — perf(webui): virtualize large JSON tables in the file viewer

## Keywords

Keywords: packages/components/src/views/JsonDataTable.vue, packages/components/src/lib/file-view.ts, vocabulary.json, table, virtualization

## Goal

`JsonDataTable` renders every row. Sample2 `vocabulary.json` carries about 2,000 terms, and
`runs/*/chapters/schema/vocabulary.json` repeats that size. Add row windowing and a visible row
count. Sorting must still operate on the full dataset.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Add a failing test with 5,000 rows: mount renders at most 100 `file-table-row` nodes, and the footer reports `5,000 rows`.
- [ ] Add a failing sort test: sorting a 5,000-row table orders the full array, not only the visible window.
- [ ] Reuse `windowedList` from `lib/list-window.ts` with a fixed row height and overscan; render top and bottom spacer rows so the scrollbar keeps the full height.
- [ ] Keep column headers sticky and expose `data-testid="file-table-row-count"`.
- [ ] Benchmark `vocabulary.json` (2,000 rows): record mount time and rendered row count before and after.
- [ ] Add the row-window rule to `docs/steering/layout/studio.md` section 10.4b.

## Done when

- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/views/JsonDataTable.test.ts src/views/FileView.test.ts` exits 0.
- The benchmark shows at most 100 rendered rows for the 2,000-row file.
- `pnpm lint && pnpm typecheck` exit 0.

<!-- provenance: row=fcdc3f653391 -->
