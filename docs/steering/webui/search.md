# Search API (T423)

The index is built by a pipeline (`extract-search-doc` → `build-search-index`, see
[tools/implemented.md](../tools/implemented.md)) and lives at `.mt/index/search.json`; the backend
only reads it (`server/utils/search-index.ts`, cache keyed by `mtime`+`size`, never writes `.mt/`).

- `GET /api/search?q=&limit=20&offset=0` → `{ tookMs, degraded, index: { version, builtAt, docCount }, results }`.
  Ranking is tf·idf with prefix expansion, a trigram + bounded Damerau-Levenshtein typo fallback,
  title ×3 / phrase ×2 boosts, and a 20 ms budget (`degraded: true` drops to exact + prefix).
  Each result carries `snippet.highlights` offsets, so both skins mark the same ranges.
- `GET /api/search?recent=1&limit=N` — empty query: newest documents by `mtime`.
- `404 { error: 'Index not built' }` — file missing, corrupt or of an unknown `version`; never a crash.
- `400` — blank `q` without `recent=1`.
- `POST /api/search/rebuild` `{ pipeline?, pipelineName? }` → `{ runId }`; the route starts the
  index pipeline as a normal run (default `pipelines/search-index.ts`; sample1 passes `pipelines/pipe15-search-index.ts`), so the Runner is the writer.
  A second request within 1 s coalesces (409). A path outside the project is a 400.

The navbar `SearchBox` (`@mt/components`) fetches only on focus/input, debounces ~150 ms, supports
↑/↓, Enter, Esc and `/`, and shows the "index not built" hint with a Rebuild CTA. It renders
`snippet.highlights` as `<mark>` runs (never `v-html`); selecting a result opens a `file:` tab only
when its `source.ref` names a project document (`lib/search-nav.ts`). Sample: `samples/sample1-tutorial` pipe15 (`pipelines/pipe15-search-index.ts`).
