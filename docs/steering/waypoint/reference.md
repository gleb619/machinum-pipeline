# Waypoint — URI schemes, annotations, atomicity

> Part of [the waypoint steering doc](../waypoint.md).

## URI Scheme Reference

| ID | Scheme | File | Source | Target | Notes |
|---|---|---|---|---|---|
| WT001 | `jsonl://./file.jsonl` | `jsonl.ts` | ✓ | ✓ | Supports glob patterns for source |
| WT002 | `md://./chapters/` | `md.ts` | ✓ | ✓ | Markdown files in directory; source `?split=chunks\|paragraphs\|lines` fans each file out with the registered splitter; target `?series=true` splits each document with the registered `series` splitter before writing |
| WT003 | `hs://` / `http://` / `https://` | `http-server.ts` / `http-target.ts` | ✓ | ✓ | Long-lived HTTP POST endpoint (`hs://`/`http://`); outbound HTTP client (`http://`/`https://`) |
| WT004 | `chapter://./en/` | `chapter-output.ts` | — | ✓ | Language-folder chapter layout (`<dir>/<lang>/chapter<N>.md`); `?prune=true` deletes stale `chapter<N>.md` files (root + one `lang/` level) on a fresh run, never on resume; sample1 registers this target under its own `@ru` alias; the read side is WT018 |
| WT005 | `schema-doc://./docs/` | `schema-doc.ts` | ✓ | ✓ | Per-chapter schema doc files; source reads a directory of `chapter<N>.schema.md` (one envelope per file, sorted by chapter) or a single `.schema.md` file |
| WT006 | `git://<path>?via=<scheme>&branch=<b>` / `git://?inner=<endpoint>` | `git-worktree.ts` / `git-inplace.ts` | ✓ | ✓ | Two modes: worktree (`via` names any registered inner scheme, optional auto-commit + ff-merge on close) and in-place (`inner` runs in the working tree, target commits a scoped pathspec on close; `?onNoGit=journal\|fail`). `git://?slot=` is a definition-time slot hole |
| WT007 | `range://<start>..<end>` | `range.ts` | ✓ | — | Integer generator; `?step=` magnitude, direction derived |
| WT008 | `void://` | `void.ts` | — | ✓ | Discards everything (like /dev/null) |
| WT009 | `console://` | `console.ts` | — | ✓ | Terminal sink (stdout/stderr), per-envelope, target-only |
| WT010 | `events://<channel>` | `events.ts` | ✓ | ✓ | Source: live bus subscription — custom channel (`emitEvent()`) or lifecycle type, with `?only=`, `?limit=`, `?timeout=`. Target: run-scoped lifecycle log (`[lifecycle] …` lines) |
| WT011 | `review://./out.md` | `review.ts` | — | ✓ | Glossary pending-proposals review queue as markdown |
| WT012 | — | — | — | — | Retired write-side scheme: a string-form splitter subflow now auto-publishes into the matching `WT015` buffer |
| WT013 | `ephemeral://<namespace>` / `mem://<namespace>` | `ephemeral.ts` | ✓ | ✓ | Process-local in-memory buffer; target clears on open |
| WT014 | `batch://group\|members\|return` | `batch-scope.ts` | ✓ | ✓ | Scope-local child-side views of a batch subflow (`.subflow('batch://?size=N', pipe)`); valid only inside a batch child, not the global `batches://` buffer |
| WT015 | `batches://` … `words://` | `entity-buffers.ts` | ✓ | ✓ (`batches` only) | Process-global, namespace-scoped typed entity-buffer family: `batches`, `chapters`, `paragraphs`, `chunks`, `tokens`, `lines`, `words`; ladder rungs are source-only; `batches://` is the global package buffer, unrelated to WT014 `batch://` |
| WT016 | `book://./out/book` | `book.ts` | — | ✓ | Writes the assembled book: `book.md` (markdown) + `book.json` (TOC + warnings); needs the `book` variable from the `book-compiler` tool |
| WT017 | `emit://<channel>` | `emit.ts` | — | ✓ | Publishes each envelope as a custom bus event; `?payload=item\|items\|envelope\|meta`. Consumed by an `events://<channel>` source |
| WT018 | `chapter://./en/` | `chapter-input.ts` | ✓ | — | Chapter-typed source (directory, or a single `.md` file): one envelope per chapter with `meta.chapterNum` stamped, names decide the corpus and the `# Chapter N` heading fallback runs only on a corpus with no numbered names; `?only=1,3` narrows, else `MT_ONLY_CHAPTERS`; `?split=chunks` drops leading YAML frontmatter, parses the body on `---` lines with core `parseChunks`, and yields one envelope per part with `meta.partIndex`/`partCount` (one part when there are no separators) |

## Annotations

Every scheme factory carries the same annotation triple as a tool: one sealed runtime
`waypoint` annotation, one `useCase` annotation, and one `category` annotation. The
`waypoint` ID is the `ID` column above; source and target factories share it when they
are one waypoint, while a side registered under its own ID gets its own row (`chapter://`
is WT004 as target, WT018 as source). `meta.schemes` lists the URI schemes the factory
serves and `meta.direction` is `source`, `target` or `both`. One ID may cover different
scheme sets per direction — WT003 is the `hs://`/`http://` source and the
`http://`/`https://` target. The `useCase` ID is repeated in `waypoint().refs`, so
`pnpm annotations --kind waypoint` shows a non-empty REFS column and grepping a `UC###`
finds the waypoint that implements it.

Category names are canonical and live in `packages/waypoint/src/annotation-categories.ts`
(`WAYPOINT_CATEGORIES`):

| Category | Meaning |
|---|---|
| `storage` | Persists envelopes to files/directories (`jsonl`, `md`, `chapter-output`, `schema-doc`, `book`, `review`, `chapter-input`) |
| `transport` | Network I/O (`http`/`hs`/`https`) |
| `buffer` | Process-local buffers and scoped views (`ephemeral`/`mem`, entity buffers, `batch://`) |
| `generator` | Produces values without storage (`range`) |
| `events` | Run-event stream (`events`, `emit`) |
| `sink` | Consumes without persisting (`void`, `console`) |
| `workspace` | Git worktree isolation (`git://…?via=…`) |

Each module annotates its factory right next to the registry call. `registerWaypointPair`
seals the triple for a source/target pair:

```typescript
// packages/waypoint/src/jsonl.ts
registerWaypointPair({
  id: 'WT001',
  source: {
    factory: createJsonlSource,
    name: 'jsonl source',
    description: 'Streams JSONL envelopes from a file or glob pattern.',
    schemes: ['jsonl'],
    useCase: useCase('UC021'),
    category: category(['storage']),
  },
  target: {
    factory: createJsonlTarget,
    name: 'jsonl target',
    description: 'Writes envelopes to a JSONL file.',
    schemes: ['jsonl'],
    useCase: useCase('UC022'),
    category: category(['storage']),
  },
})

// consumer
annotationsOf(createJsonlSource)
// [{ kind: 'waypoint', id: 'WT001', refs: ['UC021'], … },
//  { kind: 'useCase', id: 'UC021', … },
//  { kind: 'category', categories: ['storage'], … }]
```

The explicit form is equivalent:

```typescript
annotate(
  createJsonlSource,
  waypoint('WT001', {
    name: 'jsonl source',
    description: 'Streams JSONL envelopes from a file or glob pattern.',
    refs: ['UC021'],
    meta: { schemes: ['jsonl'], direction: 'source' },
  }),
  useCase('UC021'),
  category(['storage']),
)
```

Scan the process-wide registry with `pnpm annotations --kind waypoint`,
`pnpm annotations --kind useCase` or `pnpm annotations --kind category`. The
`entity-buffers.ts` family keeps one annotation per export with `meta.schemes` covering
all seven buffers (`WT015`). `WT012` is retired: splitter subflows auto-publish their
children into the `WT015` buffer instead of a separate write-side scheme.

Entity schemes descend the **Structure Ladder** (`jsonl://` → `md://` → `chunks://` ─┬→ `paragraphs://` → `lines://` → `words://` / └→ `tokens://` alternate) — see [Structure Ladder](wp-index.md#structure-ladder) below. Ladder rungs are **source-only** (creational); a string-form splitter subflow auto-publishes its output into the matching rung buffer. `batches://` is a non-ladder package buffer and stays bidirectional.

## Source/Target Shape

Every implementation follows the `Source<T>` / `Target<T>` interfaces from `@mt/core`.

```typescript
// Source: async generator
class JsonlSource implements Source<unknown> {
  uri: string
  lifestyle: 'resumable'
  async *start(ctx: SourceContext): AsyncIterable<ExchangeInput<unknown>> { … }   // stamp a stable `id`; the Runner runs toExchange
  async *resume(ctx: SourceContext, cursor: unknown): AsyncIterable<ExchangeInput<unknown>> { … }   // stamp a stable `id`; the Runner runs toExchange
}

// Target: open/write/close lifecycle
class JsonlTarget implements Target<unknown> {
  uri: string
  async open(ctx: TargetContext): Promise<void> { … }
  async write(ex: Exchange<unknown>, ctx: TargetContext): Promise<void> { … }
  async close(ctx: TargetContext): Promise<void> { … }
}
```

### Source resume contract

`resume(ctx, cursor)` must **skip `cursor` source envelopes** of the source's deterministic ordering
(`docs/steering/core/engine.md` — Source cursor). The runner counts source items, and an item is
counted only after every output it produced reached the target; replaying already-counted
envelopes makes the next resume silently skip unprocessed work. A non-number cursor means "skip
nothing" (`sourceStart = 0`). Targets that stage output align to `TargetContext.resumeWrites`
(the durable write count), not to `resumeCursor` (source items) — the two differ after a fan-out.
All waypoint resumable orderings are deterministic
(sorted file walks, buffer insertion order), so a plain skip is exact. Shared helper:
`src/resume.ts` (`resumeFrom(startFn, cursor)` / `skipEnvelopes(stream, n)`), used by `md://`,
`chapter://`, `ephemeral://`, `chapters://`/`paragraphs://`/`chunks://`/`tokens://`/`lines://`/`words://`, `schema-doc://` and `range://`.

## Atomicity Contract (hard rule)

> File writes are atomic (temp-then-rename).

Every waypoint target writes through the helpers in `@mt/core`:

| Helper | Use |
|---|---|
| `atomicWriteFile(path, data)` | Whole-file write: temp sibling → `rename` |
| `AtomicStreamWriter.open(path, runId)` | Streamed write; `commit()` renames on `close()`, `abort()` drops the temp |
| `removeStaleTmpFiles(path)` | Sweep temp files left by an interrupted run |

Target shapes:

- **Per-file targets** (`chapter://`, `schema-doc://`, `md://<dir>`) call `atomicWriteFile`
  per envelope. A crash keeps every chapter written so far intact — never a truncated one.
- **Single-file targets** (`jsonl://<file>`, `md://<file>`) accumulate into
  `<path>.tmp.<runId>` and rename in `close()`. Their `checkpoint()` flushes the staged bytes and
  returns the session envelope count; on resume (`TargetContext.resumeCursor`) they truncate the
  staging file back to the persisted boundary before appending — JSONL by complete-line offset,
  md file mode via an `<tmp>.offsets.json` sidecar of per-envelope byte offsets. Consequences:
  - a crash mid-run leaves the final file untouched (absent, or its previous content);
  - a fresh `open()` sweeps stale `.tmp.` siblings, so a rerun replaces instead of appending
    duplicates — do **not** open these targets with `flags: 'a'` yourself;
  - the final file becomes visible only once `close()` resolves, so read a target
    file only after the run reaches its checkpoint.

`Store.append` (run logs, dead-letter queue) is the one documented exception: those files are
append-only line logs, never re-read whole, so it uses `fs.appendFile` rather than temp+rename.
