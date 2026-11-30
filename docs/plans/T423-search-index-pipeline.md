# T423 — search: navbar search backed by a pipeline-built JSON index

## Keywords

Keywords: search, index, events://, pipeline, webui, tui, fuzzy, navbar

## Goal

Navbar/TUI search over a JSON index built by a Machinum pipeline from `events://` and `jsonl://`
sources, served offline by `GET /api/search`.

## Problem statement

The admin UI has no way to find content: runs, chapters, pipeline outputs, events. We want an
SSG-site-style navbar search input backed by a JSON index that is **built by a Machinum pipeline**
— dogfooding the engine, not a bespoke indexer. The pipeline subscribes to `events://` (live run
events, envelopes) and/or entity-buffer sources (`paragraphs://`, `jsonl://` artifacts), streams
content through tools into documents + terms + postings, and persists a versioned JSON index under
`.mt/`. Webui and TUI then run fuzzy/full-text search against it fully offline (HTTP-only for TUI).

UX:

- **Webui**: navbar input (top bar, `/mt` shell), debounced (~150 ms), dropdown of ranked results
  (title, snippet, source badge), full keyboard nav (↑/↓, Enter, Esc, `/` focuses input).
  Empty query → recent/hot documents; no index → graceful "index not built" hint (per T401
  degradation patterns).
- **TUI**: same screen shape per the two-skins contract (`layout.md`), keyboard-first, calls
  `GET /api/search?q=` over HTTP only. No `@mt/*` imports in `packages/tui`.

## Correction on sources

There is **no `slot://` URI scheme** today. The real building blocks are:

- `events://<channel>` source (`packages/waypoint/src/events.ts`) — live bus subscription with
  history replay, `?only=`, `?limit=`, `?timeout=`.
- Entity-buffer sources/targets registered as splitters (`paragraphs://`, `lines://`, `chunks://`,
  `tokens://`, …) and `jsonl://` for artifact files.

The design therefore anchors on `events://` + `jsonl://` (artifact re-indexing) and treats
`slot://` as an open question (could be added later as a named-slot replay source; not required
for v1).

## Data contract — `.mt/index/search.json` (v1)

Single versioned JSON document, written atomically (temp + rename, reuse the atomic-write helper
pattern from `packages/tools/src/core/fs-write.ts`):

```jsonc
{
  "version": 1,
  "builtAt": "<ISO-8601>",
  "projectRootHash": "<sha8>",
  "documents": [
    {
      "id": "doc:chapters/en/ch1",        // stable, source-provided
      "title": "Chapter 1 — The Beginning",
      "text": "…indexable plain text…",    // max N chars stored (snippet source)
      "source": { "kind": "event|jsonl|buffer", "ref": "chapReceived | .mt/runs/x/out.jsonl", "id": "<exchange id>" },
      "mtime": 1732587600000,
      "lang": "en"                          // optional
    }
  ],
  "terms": {
    "beginn": { "df": 1, "postings": { "0": [0, 5, 12] } }   // docIdx → token positions
  },
  "trigrams": {
    "beg": ["beginn"], "egi": ["beginn"], "gin": ["beginn"]
  }
}
```

Rules:

- `version` gates readers; unknown version → treat as no index, never crash.
- Documents carry only text needed for search/snippets. **No secrets**: secrets/vault values are
  never indexed — the pipeline is a plain consumer pipeline, and the indexer tool only sees what
  flows through exchanges; document the caveat that pipelines must not route secret material
  through the indexed channel (same exposure as `events.jsonl`).
- Postings are per-document token positions; `df` for ranking. Trigram → term map powers fuzzy.
- Size caps: per-doc text cap (default 16 KiB), max documents (default 50k), index file cap
  (~50 MB) — beyond caps, oldest/lowest-priority docs drop (recorded in `meta.dropped`).

## Pipeline design

Sample pipeline (consumer-authored, `samples/` or project `pipelines/`):

```ts
definePipeline()
  .from('events://chapReceived')            // or jsonl:// of artifacts for full rebuild
  .use(extractSearchDoc())                  // existing: shape envelope → {id,title,text,mtime}
  .subflow('batch://?size=200', pipe => pipe.use(buildSearchIndex()))
  .to('json://./.mt/index/search.json?atomic=true')
```

Existing pieces:

- `events://` source — done, no change.
- **Tokenizer**: extract/reuse the word tokenizer + stopword list already inside
  `packages/tools/src/normalization/stat-freq.ts` (T147). It tokenizes, lowercases, filters
  stopwords — exactly the indexing tokenizer. Promote it to a shared exported helper
  (`tokenizeIndexText()` in `packages/tools/src/normalization/`), used by both stat-freq and the
  new tool.
- **`buildSearchIndex` tool (NEW)** — `defineTool()` in `packages/tools/src/normalization/`
  (package ownership: reusable Tool implementations live only in `packages/tools`).
  Accumulates documents into an in-memory index state (a variable, per the Exchange contract —
  `setVariable(ex, VAR_SEARCH_INDEX, idx)`), tokenizes, builds terms + trigram map, and on
  `close`/final batch emits the versioned JSON document. Config vars: `maxDocChars`,
  `maxDocuments`, `storeText`. Deterministic, offline, no LLM.
- **`json://` atomic target**: check if an atomic JSON target exists (jsonl:// has atomic writes;
  json target may need `?atomic=true` flag or a new small target in `packages/waypoint/src` —
  open question below).

New tool needs a TL### annotation + catalogue entry per `tools.md`, and steering docs update
(`tools.md`, `docs/SKILL.md` bump only if CLI surface changes — it does not).

## Incremental vs full rebuild

- **v1: full rebuild.** The index pipeline is re-run (on demand, `mt run`, or webui button
  `POST /api/search/rebuild`) and replaces `search.json` atomically. Simple, matches checkpoint
  semantics (resume = rebuild from cursors).
- **Incremental (v2, follow-up)**: per-source `mtime`/event-ts watermark stored in
  `meta.watermarks`; a `.from('jsonl://')` re-read skips docs whose watermark is unchanged.
  Deletions handled via tombstone events (`emitEvent('docDeleted', {id})`).
- **Staleness/debounce**: webui search reads the index file with an in-process cache keyed by
  `(mtime,size)`; rebuild requests are debounced server-side (1 s coalescing). Search never
  blocks on rebuild — it serves the last good index.

Index location: `.mt/index/search.json` (new `.mt/index/` dir, sibling of runs/cache/events;
filesystem is already the source of truth).

## Query API

- `GET /api/search?q=<query>&limit=20&offset=0` →
  `{ "tookMs": 3, "index": { "version": 1, "builtAt": "…", "docCount": 1234 },
     "results": [{ "id", "title", "snippet", "score", "source" }] }`
  - 404 `{ "error": "Index not built" }` when `.mt/index/search.json` is missing/invalid
    version/corrupt (webui shows the T401-style degraded hint + "Rebuild" button).
  - 400 on blank `q` unless `?recent=1`.
  - Registered in `createBackendApp()` (exact-path route beside other api routes), reads file
    only, never writes `.mt/` (webui constraint: backend never writes `.mt/` except via Runner —
    the rebuild endpoint *starts a pipeline run*, which is the Runner writing, not the route).
- `POST /api/search/rebuild` → starts the index pipeline as a run (same mechanism as
  `POST /api/runs/start` with the index pipeline declared in `mt.json -> pipelines`), returns
  `{ runId }`.
- **TUI**: `packages/tui/src/api/search.ts` — thin fetch wrapper, HTTP only, same params/results
  type duplicated locally (no `@mt/*` imports). Screen per `layout.md` §4–6 labels.

**Ranking** (deterministic, offline):

1. Tokenize query like docs (lowercase, stopwords out).
2. Exact term match: score = Σ `tf` (1+log) · `idf` (log(N/df)).
3. Prefix expansion: query term matches index terms by prefix (cap 32 expansions/term).
4. Fuzzy fallback: trigram overlap between query-term trigrams and `trigrams` map → candidate
   terms → bounded Levenshtein (cap Damerau-Levenshtein distance 2, only for terms ≤ 24 chars,
   candidates ≤ 64) — an intentional misspelling still hits.
5. Field boosts: title ×3, text ×1; phrase (adjacent positions) ×2.
6. Snippet: first position window around best term hit, `…`-ellipsized, `<mark>` offsets
   returned so both skins render consistently.

Query budget: ≤ 20 ms server-side for ≤ 50k docs / 50 MB index (linear scan with early exit);
if exceeded, degrade to exact+prefix only (record `degraded: true` in response).

## Failure / degradation cases

- **No index / corrupt / wrong version**: 404; UI shows rebuild CTA. Never throw.
- **Huge payloads**: doc text cap + index cap + maxDocs; oversized docs truncated (snippet notes
  `"truncated": true`); binary/non-text items skipped by `extractSearchDoc` with a WARN log line
  via `formatLogLine`.
- **Index write torn by crash**: atomic temp+rename; reader validates `version` + trailing JSON;
  corrupt → treated as no index.
- **Concurrent rebuild + search**: reader always reads the renamed file snapshot; no locks.
- **Empty query / all-stopword query**: return recent docs by `mtime` (or empty results).
- **TUI server unreachable / 404 index**: toast per layout.md, not crash.

## Steps

1. `packages/tools/src/normalization/tokenize-index.ts` — promote tokenizer + stopwords out of
   `stat-freq.ts` (keep stat-freq behavior identical); tests.
2. `packages/tools/src/normalization/search-index.ts` — `buildSearchIndex` tool (TL### annotation,
   config vars, versioned JSON output, caps); tests: build, caps, determinism, version field.
3. `packages/waypoint` — `json://` target atomic-write support if missing (check `jsonl.ts` /
   `resumable-writer.ts` first); test.
4. `packages/webui/server/routes/api/search/index.ts` (+ `rebuild.ts`) — read-only query route +
   rebuild-via-run route; register in `createBackendApp()`; API tests incl. 404/corrupt/budget.
5. `packages/webui` query scorer module (pure fn, unit-tested): tf·idf + prefix + trigram/Lev
   budget + snippets + boosts.
6. `packages/components` navbar search component (debounce, keyboard nav, degraded hint).
7. `packages/tui` — `api/search.ts` fetch wrapper + search screen (OpenTUI/SolidJS), label
   assertions per `layout.md` §8.
8. Sample pipeline `samples/search-index/` (events:// + jsonl:// full-rebuild variants) +
   sample IT.
9. Steering docs: `tools.md` (new tool), `webui.md` (routes), `tui.md` (screen), `waypoint.md`
   (json:// atomic). `pnpm annotations`, `pnpm tools` regenerate; `pnpm build:bin` +
   `pnpm smoke:bin`; merge gates (typecheck, test, gpu, ci:local).

## Tests

- Tool unit tests: tokenizer parity with stat-freq, index build shape, caps, atomic output.
- Scorer unit tests: ranking order, prefix, fuzzy-with-typo hit, budget degradation.
- API tests: 200 happy path, 404 no index, corrupt file, `?recent=1`, rebuild 409 while running.
- Arch tests: tui has no `@mt/*` import; webui route does not write `.mt/` directly.
- Sample IT: run index pipeline → `GET /api/search` finds a known chapter.

## Open questions

1. `slot://` does not exist — is the intent covered by `events://` + entity buffers, or should a
   named-slot replay source be a separate plan?
2. `json://` atomic target: does an atomic JSON target already exist (vs jsonl)? If not, add
   `?atomic=true` to a `json://` target in waypoint — needs a one-line API decision.
3. Should rebuild be auto-triggered (watch `events.jsonl` / hook on run `done`) in v1, or
   manual-only? Leaning manual + button.
4. Multi-project: one index per project root, or a merged index across the project selector?
   Leaning per-project.
5. BM25 vs plain tf·idf — v1 plain tf·idf, BM25 as tuning follow-up.

## Assumptions

- v1 full rebuild only; incremental deferred.
- Index file `.mt/index/search.json`, per project.
- Webui backend never writes `.mt/` directly — rebuild goes through the Runner.
- Plain tf·idf ranking, caps as listed; tuned later with real corpora.

## Done when

- `GET /api/search?q=` answers from `.mt/index/search.json` (200), 404 when the index is missing
  or has an unknown version, never throws.
- A sample pipeline rebuilds the index from `events://`/`jsonl://` and the webui navbar plus the
  TUI search screen both query it with keyboard navigation and a degraded-mode hint.
- Index write is atomic, capped, and versioned; tests cover ranking, fuzzy typo hits, 404 and
  corrupt-file paths.

## Time

Planned: 4h
Estimated: 1h
<!-- provenance: task=T422 -->
