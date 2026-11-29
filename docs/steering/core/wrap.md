# Core — wrap stages, annotations, tool args

> Part of [the core steering doc](../core.md).

## Wrap, annotations, tool args

### `wrap.ts` — intra-tool stages (metrics/checkpoints inside a tool)

`wrap(name, ...stages)` composes small named stages into one async callable:
each stage's output feeds the next, the last stage's output resolves the call.
It is generic over the payload — usable inside a tool's `invoke` on
`itemOf(ex)`, but not coupled to `Exchange`:

```typescript
import { defineStage, wrap } from '@mt/core'

const parseDoc = wrap<ChapterDoc, ChapterDoc, ToolContext>(
  'chapter-doc',
  defineStage('parse', (doc, ctx) => readChapterDoc(doc)),
  defineStage('emit', (doc, ctx) => emit(doc, ctx)),
)

// inside a tool:
invoke: (ex, ctx) => parseDoc(itemOf(ex), ctx)
```

- `defineStage(name, fn)` — a named stage; `fn` may be sync or async. The
  name is used in hook payloads and error attribution.
- Interception — one design, mirroring the pipeline interceptors: registered
  per chain via `chain.intercept({ kind, fn })`, dispatched per stage.
  `before` runs in registration order (return a value to replace the input,
  throw to short-circuit); `around` is onion middleware (`next(input?)`,
  first-registered outermost — catch/replace/short-circuit); `after` runs on
  success only and receives the measured timing payload. With no interceptors
  registered the call runs straight through — no timing, no events.
- Hook payload (`StageHookEvent` / `StageResultEvent`): `chain`, `stage`,
  `index`, `path` (chain names of all enclosing wrapped chains, outer first —
  a nested `wrap` reports `['outer', 'inner']`), `input`/`output` refs,
  `ctx` (the caller-provided ctx, forwarded unchanged to every stage fn and
  interceptor), plus on success `startedAt`, `durationMs`, `outcome: 'ok'`.
  Raw data only — enough to feed `MetricsEvent`-shaped recorders and
  checkpoints without a hard dependency on `metrics.ts`.
- Errors — a failing stage throws `StageError` (`chain`, `stage`, `index`,
  `path`, original as `cause`; `retryable`/`retryAfterMs` duck-typed fields
  carried over so `withRetry` still applies). Later stages are skipped; a
  `StageError` from a nested chain rethrows untouched with its deeper path.

Public API: `defineStage`, `wrap`, `StageError` + types `Stage`, `StageFn`,
`WrappedChain`, `StageInterceptor`, `StageHookEvent`, `StageResultEvent`,
`StageOutcome`.

### `annotation.ts` — runtime annotations

One mechanism, five sealed kinds. Tools, waypoints, use cases, filters and categories are plain runtime
values (objects/functions), not classes, so annotations are ordinary frozen records attached with
`annotate()` — a `WeakMap` plus a non-enumerable `Symbol.for('mt.annotation')` property. The
annotated value keeps its shape (no enumerable keys, no serialization drift) and `annotate()`
returns the same value, so it composes inside a definition:

```typescript
import { category, tool, useCase } from '@mt/core'

export const chapterValidator = defineTool({
  name: 'chapter-validator',
  // 'annotations' is optional — user-defined tools may omit it entirely.
  annotations: [
    tool('TL200', { refs: ['UC055'] }),
    useCase('UC055'),
    category(['validator', 'markdown']),
  ],
})
```

- **Closed kind set** — `tool`, `waypoint`, `useCase`, `category`, `filter` (`ANNOTATION_KINDS`,
  frozen). The ID kinds are frozen factories with their own namespace: `TL###`, `WT###`, `UC###`,
  `FT###` (`^PREFIX\d{3,}$`). `category` instead takes a non-empty list of lowercase kebab-case names
  (`category(['validator', 'markdown'])`), stores a frozen, deduped `categories: readonly string[]`,
  and carries no `id`. There is no public factory for new kinds; adding one is a core API change.
  `filter` IDs index [filters.md](../filters.md); `@mt/filters` seals them on its **definition records**
  (a registered filter is frozen by the registry, so metadata cannot be attached to the entry).
- **Sealed records** — annotations, `categories`, `refs`, `meta` and the factory functions are
  frozen. One annotation per kind per target; re-attaching the same kind/label is idempotent,
  replacing it with a different id (or category list) throws. `annotationOf(target, 'category')`
  narrows to `CategoryAnnotation`.
- **Registry** — every `annotate()` call also records `{ annotation, target, targetName }` in the
  process-wide registry. `listAnnotations(kind?)`, `findAnnotation(id)` and `annotationsOf(target)`
  read it. `resetAnnotationRegistry()` is a test/scan helper; it does not detach metadata from values.
- **Decorator adapter** — `decorate(annotation)` returns a standard ECMAScript decorator for classes
  and methods. It deliberately avoids `context.metadata`, so the project does not need the `ESNext`
  lib or `experimentalDecorators`.
- **Optional on user code** — `annotations` and `args` are optional on `defineTool`: user-defined tools need no
  annotation or argument declarations at all. `args?: readonly ToolArg[]` allows tools to declare their input/output shapes (`item`, `meta`, `variable`) so tools like `mt tools call --info` can display help text; prefer the `itemArg` / `metaArg` / `variableArg` wrappers (see [`tool-args.ts`](#tool-argsts--ergonomic-toolarg-constructors)).
- **Coverage** — `@mt/tools` annotates every exported tool with `tool()` + `useCase()` +
  `category()`, and `@mt/waypoint` gives every scheme factory the same triple (`waypoint()` +
  `useCase()` + `category()`, with the UC id in `waypoint().refs`). `@mt/filters` annotates every
  builtin filter and alias (`FT###`), and CLI/engine entry points carry their `UC###`.
  `pnpm annotations` (repo-dev only, not part of the `mt` binary) lists the registry —
  `--kind filter` for the filter set, `pnpm filters` for the catalogue; package tests enforce
  coverage, category membership (`TOOL_CATEGORIES` / `WAYPOINT_CATEGORIES`) and ID uniqueness.

### `tool-args.ts` — ergonomic `ToolArg` constructors

`ToolArg` stays the plain JSON shape stored on `Tool.args` (`defineTool({ args })` accepts raw
objects), but tool authors should use the smart constructors so the target is never written by hand:

```typescript
import { itemArg, metaArg, variableArg } from '@mt/core'

args: [
  itemArg({ type: 'string', description: 'text to count words in' }),
  metaArg({ name: 'lang', description: 'language code', default: 'en' }),
  variableArg({
    name: 'wordCount',
    type: 'number',
    direction: 'out',
    description: 'word count set as an output variable',
  }),
]
```

- `itemArg({ name?, type?, required?, description, default? })` — target `'item'`; `name` defaults
  to `'item'`, `required` defaults to `true` (the item is almost always required).
- `metaArg({ name, type?, required?, description, default? })` — target `'meta'`; `required`
  defaults to `false`; rejects names starting with `'meta.'` because the target already implies
  the prefix.
- `variableArg({ name, type?, required?, description, default?, direction? })` — target
  `'variable'`; `required` defaults to `false`, `direction` defaults to `'in'`; use `'out'` for
  values the tool produces.
- Validation at call time throws `Error` for an empty/blank description, a name that does not
  match `^[A-Za-z][A-Za-z0-9_.-]*$`, a `metaArg` name with the `'meta.'` prefix, or a direction
  other than `'in'` / `'out'`.
- `direction` is metadata only (`'in'` = read from the Exchange, `'out'` = produced into
  variables). `mt tools call --info` renders it (falling back to `'in'`), and `mt tools list
  --json` passes it through when present.
