# Waypoint — WP index and structure ladder

> Part of [the waypoint steering doc](../waypoint.md).

## WP index (scheme catalogue)

Canonical IDs are the sealed `waypoint()` annotation IDs (`WT###`). The `WP###` column keeps the older
planned-scheme numbering so existing cross-references still resolve; rows are ordered by WT id. `WT012`
is a retired id, not a scheme.

Every factory seals the same annotation triple as a tool: `waypoint()` + `useCase()` +
`category()`, with the UC id repeated in `waypoint().refs`. `UC082` ("Use built-in URI waypoint
schemes") is the generic row for built-in schemes without a dedicated capability use case; the
specific rows are `UC013`, `UC021`, `UC022`, `UC023`, `UC024`, `UC025` and `UC059`. Category names
come from `packages/waypoint/src/annotation-categories.ts` (`WAYPOINT_CATEGORIES`), and both
invariants are enforced by `packages/waypoint/tests/annotations.test.ts`.

| WP    | WT    | Scheme(s) | File | Src | Tgt | Lifestyle | Category | UC | Used in samples |
|-------|-------|-----------|------|-----|-----|-----------|----------|----|-----------------|
| WP001 | WT001 | `jsonl://` | `jsonl.ts` | ✓ | ✓ | resumable | storage | UC021 / UC022 | sample1-tutorial |
| WP002 | WT002 | `md://` | `md.ts` | ✓ | ✓ | resumable | storage | UC082 | sample1-tutorial, sample2-practical |
| WP003 | WT003 | `hs://` / `http://` / `https://` | `http-server.ts` / `http-target.ts` | ✓ | ✓ (`http`, `https`) | long-lived (source) | transport | UC023 / UC082 | sample1-tutorial (`pipe02`) |
| WP004 | WT004 | `chapter://` | `chapter-output.ts` | — | ✓ | resumable | storage | UC059 | — (sample1 registers this target under its own `@ru` alias) |
| WP005 | WT005 | `schema-doc://` | `schema-doc.ts` | ✓ | ✓ | resumable | storage | UC082 | — (schema docs use `md://` write intents; source reads a dir of `chapter<N>.schema.md` or one file) |
| WP006 | WT006 | `git://` (`?via=<inner>` worktree, `?inner=` in-place) | `git-worktree.ts` / `git-inplace.ts` | ✓ | ✓ | resumable | workspace | UC024 / UC025 | sample1-tutorial (`pipe13-slots`), sample2-practical (`slots.git`) |
| WP008 | WT007 | `range://` | `range.ts` | ✓ | — | resumable | generator | UC082 | sample1-tutorial (`pipe06`) |
| WP009 | WT008 | `void://` | `void.ts` | — | ✓ | — | sink | UC082 | sample1-tutorial (`pipe01`/`pipe03`/`pipe04`), sample2-practical |
| WP013 | WT009 | `console://` | `console.ts` | — | ✓ | — | sink | UC082 | sample1-tutorial (`consolePreviewPipeline`) |
| —     | WT010 | `events://` | `events.ts` | ✓ | ✓ | long-lived (source) | events | UC082 | sample1-tutorial (`pipe04`: `events://chapterReady`) |
| WP010 | WT011 | `review://` | `review.ts` | — | ✓ | — | storage | UC082 | — |
| WP012 | WT012 | — (retired) | — | — | — | — | — | — | auto-publish replaces the former write-side scheme |
| WP007 | WT013 | `ephemeral://` / `mem://` | `ephemeral.ts` | ✓ | ✓ | resumable | buffer | UC082 | — |
| —     | WT014 | `batch://group\|members\|return` | `batch-scope.ts` | ✓ | ✓ (`return` only) | resumable | buffer | UC013 | sample1-tutorial, sample2-practical |
| WP011 | WT015 | `batches://` … `words://` | `entity-buffers.ts` | ✓ | ✓ (`batches` only) | resumable | buffer | UC082 | sample1-tutorial (`pipe05`: `paragraphs://`, `chunks://`, `tokens://`, `lines://`, `words://`) |
| —     | WT016 | `book://` | `book.ts` | — | ✓ | — | storage | UC082 | sample2-practical (`assemble`) |
| —     | WT017 | `emit://` | `emit.ts` | — | ✓ | — | events | UC082 | sample1-tutorial (`pipe04`: `emit://chapterReady`) |
| —     | WT018 | `chapter://` | `chapter-input.ts` | ✓ | — | resumable | storage | UC082 | — (sample1 registers this source for its own `my-target://` alias) |

`WT015` covers the seven entity-buffer schemes (`batches`, `chapters`, `paragraphs`, `chunks`, `tokens`,
`lines`, `words`). All but `batches` are source-only ladder rungs; `batches` is the non-ladder package
buffer and stays bidirectional. See [Structure Ladder](#structure-ladder).

`batch://` (WT014) is scope-local child views of the enclosing batch run; `batches://` (WT015) is the
process-global named package buffer. The similar names point at unrelated scopes.

## Structure Ladder

The **Structure Ladder** is the descent from a whole document to its smallest units. It is a tree: below
`chunks://` it branches into the text descent and the token descent.

```text
jsonl:// → md:// → chunks:// ─┬→ paragraphs:// → lines:// → words://
                              └→ tokens://
```

Each rung is a
URI scheme plus an entity type; descending one rung is a cardinality change, so it happens through a DSL op
(`.flatMap()` fans one envelope out into many, `.subflow('batch://?size=N', pipe)` groups many into one).

| Level | Scheme          | Entity type | Typical op             |
|-------|-----------------|-------------|------------------------|
| 0     | `jsonl://`      | record      | `.from()`              |
| 1     | `md://`         | document / chapter | `.flatMap()` (split into chapters) |
| 2     | `chunks://`     | chunk       | `.subflow('#chunks')` (registered splitter; token-bounded chunks) |
| 3     | `paragraphs://` | paragraph   | `.flatMap()` (split a chunk into paragraphs; carry `chunkId`) |
| 4     | `lines://`      | line        | `.flatMap()` (split into lines) |
| 5     | `words://`      | word        | `.subflow('batch://?size=N', pipe)` (group words) |
| alt   | `tokens://`     | token       | `.flatMap()` (chunk → BPE tokens; sibling of `paragraphs://`, parent `chunks://`) |

**Chunks are the coarsest rung under the document.** A document is first split into token-bounded,
`---`-separated chunks (the fixated text units sent to the LLM for translation); each chunk is then
descended into paragraphs, lines and words. A chunk is the largest unit that still fits one request; it
does not group paragraphs, paragraphs are derived from it (and carry its `chunkId`). The `chunkSplit` tool
(`@mt/tools`) fixates a chapter into `---`-separated chunks; `chunkClean` strips the separators again.

Descent with the registered splitter — one chapter in, its chunks out:

```typescript
import { definePipeline } from '@mt/core'
import '@mt/tools'                          // registers chunks/paragraphs/lines/words/series splitters

export default definePipeline()
  .from('md://./chapters/')                 // level 1 — one envelope per chapter (string body)
  .subflow('#chunks', 'chapters')           // level 2 — chapter markdown → Chunk[] (MT_CHUNK_SIZE)
                                            //           and auto-publish into chunks://chapters
```

The `chunks` splitter is the shipped form of the manual `readChapterDoc` + `splitIntoChunks` +
`heuristicTokenCount` glue; the token budget follows `meta.chunkSize` → tool option → mt.json
`settings.chunkSize` → `MT_CHUNK_SIZE` → `DEFAULT_CHUNK_TARGET`.

**Alternate route: `chunks → tokens`.** Instead of descending into paragraphs, a chunk can be tokenized into
tiktoken-style BPE tokens (`Token`: `chunkId`, `tokenId`, decoded `text`) — what the LLM actually sees. The
`tokenizeChunk()` helper (`@mt/tools` `normalization/token-splitter.ts`, `gpt-tokenizer`; ~4 chars/token fallback
flagged `heuristic`) does the split. Demonstrated by `tokenLadderPipeline` in `sample1-tutorial/pipelines/pipe05-chunks-ladder.ts`.

Rung 0 (`jsonl://`) is the entry point for machine-readable input; rungs 2–5 and `tokens://` are process-local buffers, so
a ladder that crosses a process boundary must re-enter through a file waypoint (`jsonl://`, `md://`). These rungs are
source-only. A string-form splitter subflow `.subflow('#<rung>', '<namespace>')` publishes its children into
`<rung>://<namespace>`; the next stage reads `.from('<rung>://<namespace>')`. The namespace defaults to `default`, so
`.subflow('#chunks')` fills `chunks://` == `chunks://default`. Use `batches://` when a package must survive the hop
between pipelines as one envelope (it is not a ladder rung).

### Batch subflow views: `batch://group|members|return`

Child-side views of a batch subflow (`.subflow('batch://?size=N', pipe)`, see [core.md](../core/concurrency.md#batch-subflow-subflowbatch-pipe)); no namespace, no global buffer — they read/write `RunContext.batchScope`. `batch://group` and `batch://return` are rejected in the subflow source position; `batch://members` is also accepted there as shorthand for a member child (a source-less child gets `.from('batch://members')` injected).

| URI | Kind | Meaning |
|---|---|---|
| `batch://group` | source | The package as ONE exchange (`item` = `items[]`, members carried for batch-aware tools) |
| `batch://members` | source | Each member as its own exchange (own id/meta/variables, `meta.batchIndex`, group edits stamped on); also a `.subflow('batch://members', pipe)` shorthand for a source-less child |
| `batch://return` | target | Hand a result back: group exchange -> its changed variables reach all members; member exchange -> replaces that member by id |

Outside a batch scope they throw. No `resume()`: scope state is in-memory, a resumed run replays the scope.

## Composing Waypoints: `defineWaypoint`

`defineWaypoint(source|target, hooks)` wraps an existing Source/Target **instance** with lifecycle hooks
— no new scheme registration needed:

- Source hooks: `onStart`, `filter` (drop envelopes), `onItem`
- Target hooks: `onOpen`, `onWrite`, `onClose`

Demonstrated in `samples/sample1-tutorial/pipelines/pipe07-normalize-analyze.ts` (`waypointLogPipeline`), which re-runs the normalize chain
with an audit-logging `jsonl://` source and `md://` target. The base accepts a URI string or an instance
(`defineSource(...)` / `defineTarget(...)`); the sample passes instances so the wrapped endpoints are built
explicitly next to their hooks.
