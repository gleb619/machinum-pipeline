# Core — domain entities and exchange

> Part of [the core steering doc](../core.md).

## Key Modules

### `types/domain.ts` — active-record entities

Classes, not bare interfaces. Every entity has a stable `id` (a filename for persisted entities) and its own text field; the descent methods live on the entities, so a pipeline can walk the Structure Ladder without adapters:

```ts
chapter.text                 // full markdown: `# title` + content
chapter.body()               // ChapterBody: value() / title() / content() / terms()
chapter.chunks()[0].paragraphs()[0].lines[0].words()[0].text
```

- `Book` — fields mirror the Java `machinum.book.Book` record (`uniqueId`, `ruName`, `enName`, `originName`, `link`, `linkText`, `type`, `genre`, `tags`, `year`, `chapters`, `author`, `description`, `imageId`, `imageData`, `originImageId`, `jsonlFileLink`, `jsonlFileData`, `createdAt`, `updatedAt`). `get` / `set` / `patch` / `getMeta` / `patchMeta` mutate in place.
- `Chapter` — `{ id, meta: ChapterMeta, text, terms? }`; `meta` is the YAML header (`bookId`, `url?`, `index?`) with `get` / `has` / `set` / `patch` / `toObject` helpers, plus `chapter.setMeta` / `patchMeta` / `getMeta`. `text` is full markdown; `title` / `content` are mutable string accessors; `body()` returns the read-side `ChapterBody`; `chunks()` / `paragraphs()` / `lines()` / `words()` descend and serialize back through `text` / `toMarkdown()`.
- `Chapter.terms` / `ChapterBody.terms()` — the `ReportedTerm[]` the translation model reported for this chapter (`{ term, ru: string | null, type: ReportedTermType | null }`, from `ChapterInit.terms?`; core only carries the report, parsing it out of a reply is `@mt/tools`). Never `undefined`: `[]` when there is no report; entries are copied in and out, so a caller cannot mutate the chapter's list. It is raw metadata, not the glossary: `pending` proposals and glossary entries stay in `@mt/tools`. `toInit()` and the tree views keep it, so it survives checkpoints and JSON cloning.
- `Chunk.text`, `Paragraph.text`, `ParagraphLine.text`, `LineWord.text`, `ChapterLine.text`, `ChapterLineWord.text`, `Token.text` — the plain text payload. `Chunk.paragraphs()`, `Chunk.tokens()` (needs `opts.tokenize`), `Paragraph.lines` (getter), `ParagraphLine.words()`, `ChapterLine.words()`.
- `Chunk.tokenCount` is the token-count field (`tokens()` is the token descent).
- Mutation helpers: `line.text`, `paragraph.setText()` / `insertLine()` / `removeLine()`, `chapter.title` / `chapter.content`. Serialization joins chunks on `\n\n---\n\n` (custom `opts.separator`), paragraphs on `\n\n`, lines on `\n`.
- Ids are view-local and deterministic (`<chapterId>:c0:p0:l0:w0`); Sources still provide top-level ids, the engine never mints. Core does structural splitting only; token-bounded chunking/BPE stays in `@mt/tools` behind `opts.splitChunks`, `opts.splitParagraphs`, `opts.splitLines`, `opts.splitWords` and `opts.tokenize`. `splitWords` returns span objects (`{ word, start, end }`) so `line.wordAt()` / `line.replaceWord()` stay positional.
- Round-trip is best-effort: CRLF, leading/trailing whitespace and separator-line style are normalised; frontmatter/`ChapterDoc` metadata stay in `@mt/tools`.

### `domain-tree.ts` — fluent view aliases

`chapterTree(chapter, opts?)` / `parseChapterTree(markdown, { id, meta }, opts?)` normalize a `Chapter` (or constructor input) into `ChapterNode`; the node classes (`ChapterNode`, `ChunkNode`, `ParagraphNode`, `LineNode`, `WordNode`, `TokenNode`) are thin subclasses of the domain classes, kept for the fluent entry point and markdown adapters. `ChapterBody` remains the scenario-agnostic read view (`value()` = full markdown, `title()` = H1, `content()` = below-H1 descent, `terms()` = the chapter's reported terms); `chapterBody(chapter)` / `chapterBodyFromMarkdown(markdown, { id, meta })` adapt a `Chapter` or markdown into it. Tools that accept "some chapter body" normalize through this seam instead of inventing private paragraph shapes.

### `exchange.ts`

The data unit is a Camel-style **Exchange** (replaces the bare Envelope; `Envelope<T>` stays as a
deprecated alias of `Exchange<T>`). Modeled on the Java `FlowContext` / `FlowArgument`:

```typescript
type Qualifier = 'new' | 'old' | 'copy' | 'alt'
interface Variable<U> { id; name; qualifier: Qualifier; value: U; timestamp: string; ephemeral: boolean }
interface Exchange<T> { id: string; item: T /* materialized copy of the `item` variable */; items?: T[]; meta: { chapterId?; paragraphId?; lineId?; [k]: unknown }; variables: Variable[] }
interface ExchangeInput<T> { id?; item: T; items?; meta?; variables? }   // loose shape Sources may yield
```

An Exchange is a **plain JSON-serializable object**; all operations are pure free functions returning a NEW exchange:
`createExchange`, `toExchange` (normalizer), `withItem` (derive output from input; pushes the `item` variable), `itemOf` / `oldItemOf` / `itemsOf` (accessors), `withMeta`,
`variable`, `getVariable` / `findVariable` / `getOldVariable` / `hasVariable`, `setVariable(s)`,
`withVariable`, `withoutVariable`, `replaceVariable`, `pushVariable` (current `new` becomes `old`,
the value becomes `new`; Java `push`/`rearrange`), `copyVariable`, `withoutEphemeral`,
`withoutEmpty`, `withoutOldAndEmpty`, `mergeVariables`. Empty = `null`/`undefined`, blank string or
empty array (`isEmptyValue`).

Conventions:

- **`meta` is identity/provenance only** (`chapterId`, `paragraphId`, `lineId`, `chapterNum`,
  `lang`, `filePath`, `parentId`, ...) - things Sources stamp. Anything a tool *computes* (llm config,
  token counts, glossary, summary, `mdOutputs` write intents, ...) is a **variable** with a constant
  name exported from the tool module (`VAR_*`).
- **Tools derive output from input** (`withItem(ex, out)`, `setVariable(ex, ...)`) so `id`, `meta`
  and `variables` propagate. Never rebuild `{ item, meta }` from scratch.
- **The payload is a variable.** `ITEM_VARIABLE = 'item'` (qualifier `new`) is the single source of truth, so
  the payload has the same history as any variable: `withItem(ex, v)` is `pushVariable(ex, 'item', v)` (+ clears
  `items`), the previous payload stays as the `old` item variable (`oldItemOf(ex)`). Design choice (b):
  `ex.item` stays as a materialized convenience field (~345 `.item` call sites; plain-JSON and spread-friendly)
  kept in sync by every helper (`createExchange`, `withItem`, `withVariable` family, `toExchange`,
  `fromPersisted`); `fromPersisted`/`itemOf` rebuild `item` from the variable (variable wins), `toPersisted`
  never writes an `item` field. `toExchange` treats a literal whose `item` field differs from its variable
  (`{ ...env, item: x }`) as a payload edit and pushes it (history kept); prefer `withItem`. `items` (batch
  list) stays a plain field (`itemsOf(ex)` = `items ?? [item]`) and is persisted as-is. Item variables (new+old)
  are excluded from `hashableVariables`/cache keys and from `mergeVariables` (batch/flatMap build their own);
  cache keys hash the payload via `ex.item`, so equal payloads hash equally regardless of history. The `item`
  variable is never ephemeral and survives `withoutEmpty`/`withoutOldAndEmpty`/`withoutEphemeral`/`withoutVariable`.
- **Persistence contract: `meta` is in-flight only; `variables` are persisted.** `toPersisted(ex)` /
  `fromPersisted(p)` define the persisted form `{ id, items?, variables }` (the payload is the `item` variable, no separate `item` field): `meta` is dropped
  (rehydrates as `{}`), ephemeral variables are dropped, all other variables keep id/qualifier/timestamp.
  Where it applies: dead-letter entries (`dead-letter.jsonl`) and the `jsonl://` target write the persisted
  form. Checkpoints (`state.json`) and `events.jsonl` hold no exchange payload at all; resume replays from the
  Source cursor, so `meta` is re-derived by the Source and variables are recomputed by the tools. Exceptions:
  the tool cache (`.mt/cache/`) is keyed by `meta` + non-ephemeral variables and stores the tool output as-is
  (a hit only occurs for identical meta, so it stays consistent); `mt tool` stdin/stdout is process-to-process
  interchange (in-flight), so it carries `meta`. Rule for authors: anything that must survive
  pause/resume/dead-letter goes in a variable.
- The Runner calls `toExchange` at every boundary (source output, after each tool), so literals
  without `id`/`variables` still work from Sources; a missing `id` is minted as `ex-<n>`.
- Engine: `batch` get a new `batch-<n>` id and **merge variables** (later wins on
  name+qualifier clash), meta of the first item; `flatMap` and `split` children inherit the parent's
  variables, get id `<parentId>.<n>` and `meta.parentId`. Cache keys hash `item/items/meta` + non-ephemeral
  variables (`id` and ephemeral variables excluded). Dead-letter writes the full exchange.
