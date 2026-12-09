# T351 — waypoint: md:// re-reads the whole tree once per pipeline stage

## Keywords

Keywords: packages/waypoint/src/chapter-input.ts, packages/waypoint/src/md.ts, packages/waypoint/src/file-walk.ts, walkFiles, discovery cache, mtime, LRU

## Goal

sample2 opens 23 files / 106KB 13x per phase run; cache discovery by `(path, mtime)` with an LRU bound.

Concretely: every `md://` source resolution re-walks the chapter tree (`walkFiles` in
`packages/waypoint/src/file-walk.ts`, called from `chapter-input.ts` and `md.ts`), so a multi-stage run
pays the full walk + read 13x. Deliver: a discovery cache keyed by `(path, mtimeMs)` shared per process
(module-level or GlobalContext-held) with an LRU bound (fixed entry cap, e.g. 512 — no unbounded growth),
so repeated resolutions within one run hit the cache and an on-disk change (mtime bump) invalidates the
entry. Keep the cache internal to `@mt/waypoint` — no new public API; correctness bar: a file edited
between two resolutions of the same `md://` URI must be re-read (property test).

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 15m

## Steps

- [ ] Measure first: instrument or count walk/read calls in a sample2-like two-stage run to record the
      current 13x number (command + figure for the report).
- [ ] Add the `(path, mtimeMs)` discovery cache with an LRU bound in `@mt/waypoint` (internal module),
      wired into the `walkFiles`/corpus-discovery path used by `md://` sources.
- [ ] Property tests: (a) repeated resolution reads the tree once; (b) editing a file between
      resolutions (mtime bump) yields the new content; (c) cache stays bounded at the cap.
- [ ] Re-measure: same instrumented run shows the reduced read count; record before/after numbers.

## Done when

- `pnpm vitest:heavy packages/waypoint` exits 0 with the three cache property tests.
- Before/after read counts recorded in the report (measured, not estimated).
- `pnpm exec biome ci packages/waypoint && pnpm typecheck` exits 0; no new public API exported.

<!-- provenance: row=c6a54c3051f7 -->
