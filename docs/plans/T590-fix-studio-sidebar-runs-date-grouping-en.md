# T590 — fix(studio): sidebar runs date grouping, Enter target, unknown dates, and load-more reset

## Keywords

Keywords: Sidebar.vue, Sidebar.runs.test.ts, runDateSection, runOrderKey, visibleRuns, Enter target, load more, date grouping

## Goal

The sidebar runs list has real edge-case defects:
- sorting uses `run.started ?? ''` while grouping falls back to the run-id date, so mixed data can show duplicate `Today` headers in the wrong order;
- `state` sort interleaves same-state runs across dates and repeats date headers;
- Enter opens `filteredRuns[0]` before the visible sort, not the top rendered run;
- the 50-row window never resets when the query, sort or family changes;
- an undated run is mislabeled `Earlier`.

Use one effective timestamp for sort and grouping. Date buckets must be unique and ordered. Reset
the visible window on any scope change.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 1h

## Steps

- [ ] Add `runTimestamp(run)` parsing `started`, else the id date, else `null`; use it for sorting and grouping.
- [ ] Bucket by date first, order buckets by section rank, then sort inside each bucket by the selected mode.
- [ ] Add an `Unknown` date bucket; do not label undated runs `Earlier`.
- [ ] Make Enter open `visibleRuns.value[0]`.
- [ ] Reset the visible limit to `RUN_PAGE_SIZE` when query, sort or family changes.
- [ ] Tests: mixed started/id data, state sort with today/yesterday/today, unknown date, multiple matches with default `newest`, load 120 then filter.

## Done when

- No duplicate date header can appear in any sort mode.
- The Enter target equals the top rendered row.
- `scripts/heavy-run.sh pnpm --filter=@mt/components exec vitest run src/shell/Sidebar.runs.test.ts` exits 0.
- `pnpm lint:vue-watch` and `pnpm --filter=@mt/components run typecheck` exit 0.
<!-- provenance: row=d9007fc1df9b -->
