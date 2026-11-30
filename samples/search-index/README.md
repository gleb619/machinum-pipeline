# search-index — build an offline search index with a pipeline

Dogfoods the engine: the admin UI navbar (and the TUI search screen) need full-text search, and
the index behind it is produced by a **Machinum pipeline**, not a bespoke indexer. The pipeline
reads chapters from `jsonl://` or live run events from `events://`, normalises them into search
documents and atomically writes a versioned JSON index to `.mt/index/search.json`. `mt serve`
then answers `GET /api/search?q=` from that file — fully offline, no network calls.

## Pipelines

| File | Source | When to use |
|---|---|---|
| `pipelines/search-index.ts` | `jsonl://./data/chapters.jsonl` | Full rebuild from an artifact; the `POST /api/search/rebuild` target |
| `pipelines/search-live.ts` | `events://chapReceived?limit=50` | Live fold of run events while a producer is emitting |

Both share the same shape: `extract-search-doc` turns each envelope into
`{ id, title, text, mtime, source }`, and a `batch://` child hands packages of documents to
`build-search-index`, which accumulates them per run, tokenizes each document, and rewrites the
whole index atomically. The last batch leaves the complete file in place.

## Quick start

```bash
pnpm install                      # link @mt/* workspace packages
pnpm run runner                   # full rebuild from data/chapters.jsonl
pnpm run runner:live              # live variant — needs a run emitting chapReceived

mt serve --project .              # the navbar in /mt and the TUI both query /api/search
pnpm test                         # pipeline → GET /api/search integration test
```

## The index file (v1)

```jsonc
{
  "version": 1,
  "builtAt": "2026-01-01T00:00:00.000Z",
  "projectRootHash": "<sha8>",
  "documents": [{ "id": "chapter-1", "title": "…", "text": "…", "mtime": 1732587600000,
                  "source": { "kind": "jsonl", "ref": "data/chapters.jsonl", "id": "chapter-1" } }],
  "terms": { "beginning": { "df": 1, "postings": { "0": [1] } } },
  "trigrams": { "beg": ["beginning"] },
  "meta": { "docCount": 3, "dropped": 0, "maxDocChars": 16384 }
}
```

`version` gates the reader: a missing, corrupt or unknown-version file is reported as
"index not built" (HTTP 404), never as a crash. Writes go through a temp file + rename, so a
reader never sees a half-built index. Caps: 16 KiB of text per document, 50 000 documents,
50 MB serialized — the oldest documents drop past a cap and are counted in `meta.dropped`.

**Secrets are never indexed.** The indexer only sees what flows through the exchanges you route
into it, so keep vault/secret channels out of the indexed pipeline (the same exposure as
`events.jsonl`).

## Querying

```bash
curl 'http://localhost:3000/api/search?q=beginning&limit=5'   # ranked, fuzzy, tf·idf
curl 'http://localhost:3000/api/search?recent=1&limit=10'     # empty query → recent documents
curl -X POST http://localhost:3000/api/search/rebuild         # starts pipelines/search-index.ts
```

Ranking is deterministic and offline: exact terms, prefix expansion, a trigram + bounded
Damerau-Levenshtein fallback for typos, title ×3 and phrase ×2 boosts. Queries are budgeted at
20 ms; a query that exceeds it degrades to exact + prefix terms and says `"degraded": true`.
Snippets carry `highlights` offsets so the web navbar and the TUI render the same hits.

The web navbar (`packages/components`) focuses on `/`; the TUI client (`packages/tui`, HTTP-only)
is `src/api/search.ts` + `src/search.ts`.

## Layout

```text
data/chapters.jsonl            three-chapter fixture
pipelines/search-index.ts      full rebuild (jsonl://)
pipelines/search-live.ts       live subscription (events://)
tests/search-index.test.ts     pipeline → index → GET /api/search
```

See [docs/steering/tools.md](../../docs/steering/tools.md) (`extract-search-doc` TL287,
`build-search-index` TL288) and [docs/steering/webui.md](../../docs/steering/webui.md) for the
routes.
