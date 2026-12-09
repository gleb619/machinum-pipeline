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

- [x] Measure first: instrument or count walk/read calls in a sample2-like two-stage run to record the
      current 13x number (command + figure for the report).
- [x] Add the `(path, mtimeMs)` discovery cache with an LRU bound in `@mt/waypoint` (internal module),
      wired into the `walkFiles`/corpus-discovery path used by `md://` sources.
- [x] Property tests: (a) repeated resolution reads the tree once; (b) editing a file between
      resolutions (mtime bump) yields the new content; (c) cache stays bounded at the cap.
- [x] Re-measure: same instrumented run shows the reduced read count; record before/after numbers.

## Result

Corpus: 23 chapter files, 106,136 bytes; 13 resolutions of `chapter://<dir>` and `md://<dir>`.

Command: `strace -f -e trace=openat node measure.mjs <scheme> <corpus> 13`.

| Scheme | Before (content + dir opens) | After (content + dir opens) |
|---|---|---|
| `chapter://` | 299 + 13 | 23 + 1 |
| `md://` | 299 + 13 | 23 + 1 |

After the change every resolution issues one `statx` per file and per directory. The 299 `statx`
calls replace the 276 avoided content reads; the file text is read once per unchanged mtime.

Tests: `pnpm --filter=@mt/waypoint exec vitest run tests/discovery-cache.test.ts` → 5 passed.
Package suite: `pnpm --filter=@mt/waypoint exec vitest run` → 326 passed.

## Done when

- `pnpm vitest:heavy packages/waypoint` exits 0 with the three cache property tests.
- Before/after read counts recorded in the report (measured, not estimated).
- `pnpm exec biome ci packages/waypoint && pnpm typecheck` exits 0; no new public API exported.

<!-- provenance: row=c6a54c3051f7 -->
