# Waypoint — md:// dir mode, adding a scheme, aliases

> Part of [the waypoint steering doc](../waypoint.md).

## `md://` dir mode — write intents

A tool never names an output root. It appends an entry to the `mdOutputs` variable (the target also still reads legacy `mdOutputs` variable):

```typescript
{
  name: 'schema-doc',      // logical slot, used in diagnostics
  subdir: 'schema',        // relative to the target root; '' = root itself
  filename: 'chapter1.schema.md',  // basename only
  content: '…',
}
```

The `md://` target resolves the root in `open()` (`absolute URI path` → `waypoint.md.defaultFolder` →
`project.root`) and writes `join(root, subdir, filename)` per intent, atomically. `subdir` must be
relative and free of `..`; `filename` must be a basename. Violations throw — they are tool bugs, not
paths to normalize. `dir` is a deprecated alias for `subdir` (removed next release).

Consequence: retargeting `.to('md://./out')` moves every intent, and tools stay reusable across
layouts. `md://<file>` single-file mode ignores `mdOutputs` entirely.

## Adding a New URI Scheme

1. Create `packages/waypoint/src/<scheme>.ts` implementing `Source<T>` and/or `Target<T>`
2. Call `registry.registerSource('<scheme>', factory)` and/or `registry.registerTarget('<scheme>', factory)` at module level (side-effect)
3. Re-export from `packages/waypoint/src/index.ts`
4. Write tests in `packages/waypoint/tests/builtins/`

### Aliases (programmatic)

Two kinds of alias, both registered from code through builder APIs in `@mt/core`. Aliases are
transparent: no new Source/Target, no engine node — just registry indirection.

#### URI aliases (`@name`)

`@name` in `.from()` / `.to()` is resolved against the project's `mt.json` `uris` table first,
then against code-registered aliases:

```ts
import { defineWaypointAlias } from '@mt/core'

defineWaypointAlias('@en')
  .to('md://./chapters/en')
  .describe('English chapter directory')   // optional
  .register()
```

After that `.from('@en')` behaves exactly like `.from('md://./chapters/en')`. Chains are
supported (`@en` → `@chapters` → real URI) with the same `MAX_URI_ALIAS_DEPTH = 10` cap and
cycle detection as `mt.json` aliases; the full chain appears in the error. Registering the same
name with the same target is a no-op; a different target is a hard definition-time error.
Because the `mt.json` table is consulted first, project config stays the operator's override
surface for any name both sources define.

#### Scheme aliases

A scheme alias is a shorthand scheme that resolves to the canonical scheme's
Source/Target/splitter/buffer-writer factories and shares its key space (`mem://buffer` and
`ephemeral://buffer` address one buffer: process-local, target clears on open). Register one
with:

```ts
import { defineSchemeAlias } from '@mt/core'

defineSchemeAlias('mem')
  .to('ephemeral')
  .describe('Short form of ephemeral://')   // optional
  .register()
```

Alias→alias chains are allowed up to 10 hops; cycles are rejected at registration. A duplicate
pointing at the same canonical scheme is a no-op; a conflicting one (different target, or a name
already used as a canonical scheme) is a hard error.

**Built-in scheme aliases are declared only in `packages/waypoint/src/builtin-aliases.ts`**
(`BUILTIN_SCHEME_ALIASES`), which registers each entry through `defineSchemeAlias()` at module
load — the table is the one place where shorthands are visible and reviewed. `schemeAliases('<canonical>')`
returns the canonical scheme first, then every registered alias, so one
`registerWaypointPair()` call covers all spellings — never repeat an alias inline in another
module. Code-level `@name` URI aliases are declared where the pipeline/project module is defined
with `defineWaypointAlias()`; per-project overrides stay in `mt.json` `uris`.

## Tests

```text
packages/waypoint/tests/builtins/
├── jsonl.test.ts          # JSONL read/write, glob source
├── md.test.ts             # Markdown source/target + dir-mode chapterNum validation
├── chapter-output.test.ts # lang/chapterNum path-validation rejections + happy path
├── chapter-input.test.ts  # chapter-typed source: names win over the heading fallback, ?only=, order, resume tail
├── http-server.test.ts    # HTTP source (real Fastify server)
├── http-target.test.ts    # HTTP target (local node:http server on an ephemeral port)
├── git-worktree.arch.test.ts
├── range.test.ts / range.arch.test.ts   # integer generator: directions, step, validation, resume skip
├── void.test.ts / void.arch.test.ts     # sink no-ops; source-side resolution must throw
├── console.test.ts / console.arch.test.ts # terminal sink formatting, prefix/envelope/stream, target-only registration
├── emit.test.ts / emit.arch.test.ts     # bus publishing, payload modes, end-to-end events:// subscription
├── review.test.ts / review.arch.test.ts # glossary review queue render + atomic write; target-only registration
├── entity-buffers.test.ts # entity buffer schemes: source-only rungs, auto-publish, namespace isolation
└── settings.test.ts
```

Architecture tests (`.arch.test.ts`) verify the registered schemes and interface shapes without full I/O.
