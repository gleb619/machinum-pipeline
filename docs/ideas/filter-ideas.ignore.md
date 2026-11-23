# Filter — design ideas (draft)

Status: DRAFT / brainstorming. Not approved. No code yet.

## Problem

Today keeping only some items means a `Tool` (`predicate`-style JS tool that returns `null`/drops
items) or `flatMap()` tricks. Filters are a first-class pipeline concept (keep matching items,
cardinality shrinks, checkpoint-friendly) but not first-class in the DSL. A named filter like
`filter://odd` must be reusable against any stream whose items it understands (e.g. a `range://`
source feeding it).

## Core concepts

Two parts, mirroring how `subflow`/`batch://` work today:

1. **Filter (named, predefined)** — a reusable predicate, registered like waypoint URI schemes:
   `filter://odd`, `filter://even`, `filter://non-empty`, `filter://between/1..10` etc.
   It has metadata: what item shapes / source kinds it accepts (numeric range, text, exchange metadata).
   Filters are stream-level: they inspect the current stream and drop non-matching items.
2. **DSL entry points** — two accepted forms, see below: subflow-style named filter
   (`.subflow('filter://odd')`) and inline callback (`.filter((item) => …)`).

## Packages

- **`packages/filters`** (new) — owns all filter implementations and builtin aliases.
  Filter primitives (registry types, `defineFilter()`, `defineFilterAlias()`, the `filter://`
  sub-source) stay in `packages/core`, same split as tools/waypoint.
- **`packages/common`** (new) — code shared between packages, created when dedupe is actually
  needed (e.g. matchers used by both `@mt/filters` and `@mt/tools`).

## Named filter registry

- Annotation markers like tools: `filter()` → `FT###`, listed by `pnpm annotations`.
- **Builtins live in `packages/filters`** — declared in code, each registered with
  `defineFilter()`:

  ```ts
  // packages/filters — builtin filters and aliases (builder API)
  defineFilter('odd')
    .when((item: number) => item % 2 === 1)
    .describe('Keeps odd numbers')
    .appliesTo('number')
    .register()

  defineFilterAlias('series-filter')
    .to('chapter-longer-than-avg?factor=1.5')
    .describe('Keeps chapters > 1.5x average length (series split)')
    .register()
  ```

  Both are builder-returning: `defineFilter(name)` / `defineFilterAlias(name)` start a builder,
  metadata chains (`when` / `to`, `describe`, `appliesTo`, params), `.register()` commits it to
  the registry. Same builder style as other `define*` APIs in the codebase.

- **Custom filters** — user pipelines/modules register their own via `defineFilter()`, like
  custom waypoint URI schemes.
- **`mt.json` declarations** — config-level filter definitions, no code needed:

  ```jsonc
  {
    "filters": {
      "big-chapters": { "kind": "builtin", "use": "chapter-longer-than-avg", "factor": 1.5 },
      "non-trivial": { "kind": "module", "from": "./filters/non-trivial.ts" }
    }
  }
  ```

  Kinds: `builtin` (parameterized built-in), `module` (JS/TS file exporting a predicate).
  Referenced in pipelines as `filter://big-chapters`. Needs config-schema work in
  `packages/cli` (mt.json loading) + registry wiring — details in the design doc.

## Alias declarations

Aliases are declared in code, inside `packages/filters` for builtins, via the
`defineFilterAlias(name).to(target).register()` builder (mt.json `alias` form may come later;
code is the standard for now):

```ts
.subflow('filter://series-filter')   // human writes this…
// …under the hood resolves to:
.subflow('filter://chapter-longer-than-avg?factor=1.5')
```

- Aliases resolve at definition time (same as URI aliases): the pipeline stores the resolved
  filter, so runs are reproducible.
- Resolution order: alias table → builtin registry → error (unknown filter).
- Reuse the existing file-based builtin alias mechanism where applicable — single resolution
  path, no parallel system.
- Aliases are transparent: no new engine node, just registry indirection. Chaining works —
  an alias is interchangeable with its target anywhere `filter://…` is accepted (`.subflow()`,
  `.fork()`, inside `pipe()`).

## DSL shape — accepted forms

Only two forms; both operate on the current stream:

```ts
// Form A — named predefined filter, subflow-style (mirrors .subflow('batch://?size=N'))
definePipeline().from('range://1..10').subflow('filter://odd').to('console://')

// Form B — inline JS predicate callback (like tap/flatMap callbacks)
definePipeline()
  .from('range://1..10')
  .filter((item) => item % 2 === 1)
  .to('console://')
```

**Hard rule: `.filter(...)` is pure syntax sugar for `.subflow('filter://…')`.** Both forms
compile to the same subflow node — `.filter(cb)` desugars to a subflow over an anonymous/inline
`filter://` predicate, `.subflow('filter://odd')` uses a registered named one. No separate
engine node type; one implementation (subflow + `filter://` sub-source), two syntaxes.

`subflow('filter://odd')` reuses the existing split-form subflow machinery: `filter://` is a
new sub-source kind (next to `batch://`) whose child applies a predicate to each envelope —
pass through if match, drop if not. It needs no child views (unlike `batch://`'s
group/members/return) — only pass/drop per envelope.

**No multi-filter sugar.** Running several filters means chained subflows — one
`.subflow('filter://…')` per filter. No variadic `.filter('a', 'b', …)`, no preset expansion.

## `pipe()` — standard subflow builder

`pipe()` is the standard way to build a subflow child: simple syntax sugar for
`definePipeline()` (same builder, shorter name, child-oriented). **Mandatory** for split-form
subflows — `.subflow('lines://', pipe()…)` instead of passing bare pipeline objects:

```ts
const cleanup = pipe()
  .subflow('filter://non-blank')
  .subflow('filter://no-url')

definePipeline()
  .from('md://myfile_before.md')
  .subflow('lines://', cleanup)
  .to('md://myfile_after.md')
```

## Semantics

- Cardinality: filter shrinks the stream (like `flatMap` may). Engine treats it as a pass-through
  node with a predicate — no new envelope IDs (keep parent's id), no checkpoint tree change.
- **Predicate contract** — receives the full `Exchange` (item, items, meta, variables). Return
  `true` = keep, `false` = drop. Async predicates are allowed but not welcome (engine runs them
  sequentially; prefer sync for stream speed).
- **Predicate failure** — a throw inside the predicate is an *item error*, handled by the
  pipeline's `onError` policy: `fail-run` (default) fails the run at that envelope, `skip-item`
  drops it, `dead-letter` routes it to the dead-letter target. Never a silent drop — a crashing
  predicate is a bug, not a "no match".
- **Batches** — if the envelope carries `items[]` (batch members), the predicate is applied
  **per member**; non-matching members are removed, and an envelope left with zero members is
  dropped. Envelopes without `items[]` are judged on `item` as usual. One rule for both — no
  separate batch mode.
- Filter preserves Exchange structure — it never mutates `item`/`meta`/`variables` beyond the
  member removal above; envelope id kept from parent.
- Drop ≠ error: dropped items are logged at DEBUG with `{ id, reason }` meta, not dead-lettered
  (dead-letter stays for failures).
- **Stateful filters: predicate pre-pass hook** — filters that need whole-stream knowledge
  (like `chapter-longer-than-avg`) get a `prepare(stream)` hook invoked once before filtering.
  **Checkpoint rule: prepare results are never persisted.** On resume after a crash, the hook
  re-runs over the checkpointed input before the remaining envelopes are replayed — the stream
  up to the checkpoint is the same, so the derived state (avg, thresholds) is identical. Simple,
  deterministic, no extra checkpoint schema.
- **Observability** — per-filter counters (`kept`, `dropped`) accumulate during the run; at
  subflow end one INFO log line per filter with `{ filter, kept, dropped }`; counts also land in
  the run report JSON. Per-item drops stay DEBUG.

## `filter://` URI grammar

Shared path-segment grammar, aligned with other waypoint URIs (`range://` etc.):

```
filter://<name>[/<params>]
```

- Params as path segments; ranges use `..` — `filter://between/1..10`, `filter://gt/5`,
  `filter://min-length/20`. `..` range syntax is shared across waypoints on purpose.
- Named options as query — `filter://chapter-longer-than-avg?factor=1.5`, `filter://no-repetition?min=8`.
- Unknown filter / bad params = definition-time error, message prefixed with the op label
  (`.subflow('filter://…')`), same style as `batchOp()` errors in `dsl.ts`.

## Name collisions

Duplicate filter name (code-registered, builtin, or mt.json) = **hard definition-time error**.
No silent override, no precedence dance — the author renames or removes one. Reproducible runs
beat convenience here.

## Decisions

1. **Registry location: `packages/filters`** (new package); filter primitives stay in
   `packages/core`. Shared filter/tool code goes to a new `packages/common`.
2. **`filter://` needs no child views** — the filter sub-source only decides pass/drop per envelope.
3. **URI grammar: path segments, `..` ranges** — `filter://between/1..10`, `filter://gt/5`;
   named options as query (`?factor=1.5`). Shared with other waypoint URIs.
4. **All filters chainable** — sequential subflows compose trivially:
   `.subflow('filter://odd').subflow('filter://between/5..100')`.
5. **Predicate contract** — full `Exchange`, sync preferred (async allowed), throw = item error
   under the pipeline `onError` policy.
6. **Batches** — predicate applied per member of `items[]`; empty-after-filter envelope dropped.
7. **Filter preserves Exchange structure** — pass/drop (+ member removal) only, envelope id kept.
8. **Type-level: type-guard narrowing** — `.filter((x): x is T => …)` narrows `I → T` in the
   builder generics.
9. **Works inside `fork()`** — `.fork('filter://odd', branch)` filters the forked stream; plain
   pass-through semantics.
10. **Stateful filters: pre-pass hook, never persisted** — `prepare(stream)` re-runs on resume
    over checkpointed input; deterministic, no extra checkpoint schema.
11. **mt.json filter kinds: `builtin` + `module`** — config holds declarations, never expressions
    (eval-in-config is a security/validation headache); inline expressions belong in code via
    `.filter(cb)`.
12. **Name collisions are hard definition-time errors** — no override precedence.
13. **Observability** — per-filter `kept`/`dropped` counters; INFO summary per subflow end;
    counts in run report JSON.

## Builtins — chapter text cleanup (ranobe/web-novel processing)

Real-world chapter text is full of junk. Proposed line-level filters (each one a named `filter://`):

- `filter://non-blank` — drop empty/whitespace-only lines.
- `filter://no-url` — drop lines that are URLs or URL-heavy (plain-text image links, `https://…`,
  `www.…`, discord/telegram invites). Regex + heuristics (link-to-text ratio per line).
- `filter://no-ads` — drop known ad/patronage/banner lines ("support on patreon", "visit our
  site", ko-fi, "advanced chapters at…"). Maintained pattern list, extensible via mt.json
  `module` filters.
- `filter://no-boilerplate` — drop site reader boilerplate ("Chapter end", "Report mistakes",
  "Previous | TOC | Next" navigation lines).
- `filter://no-repetition` — drop/collapse character spam lines: `AAAAAAAA`, `AHAHAHAH`,
  `Awoooooo`, `-------`, `_______`, `.....`, `*******`. Rule: single char (or tiny alphabet)
  repeated ≥ N times with nothing else on the line. Param: `?min=8`.
- `filter://no-typo-symbols` — drop lines that are mostly wrong symbols/characters (mojibake
  `Ã¢Â€Â™`, replacement chars ``), pure emoji walls, Zalgo text.
- `filter://min-length/<n>` / `filter://max-length/<n>` — drop lines shorter/longer than N
  (kills leftover one-char artifacts).

Other builtins: `filter://odd`, `filter://even` (numeric, pairs with `range://`),
`filter://gt/<n>` / `lt/<n>` / `between/<a>..<b>`, `filter://non-empty`,
`filter://matches/<regex>`, `filter://id-starts/<prefix>`, and the stateful
`filter://chapter-longer-than-avg` (+ `?factor=1.5`) — keep only chapters whose length exceeds
`factor ×` the run's average chapter length (default 1.5), so a downstream split tool breaks
them into parts (series-split use case).

All are simple pass/drop predicates — same engine node, no new machinery.

**Code reuse from existing tools** — several proposed filters duplicate logic that already
lives in `packages/tools` (see `pnpm tools` for the catalogue). Dedupe by moving the shared
predicate/matcher into **`packages/common`**, imported by both `@mt/filters` and `@mt/tools` —
never two copies:

- `filter://chapter-longer-than-avg` ↔ `normalization/chapter-split.ts`
  (`readStats`/`book.threshold` — avg-based oversized detection, `text-splitter.ts`
  `createSeriesSplitTool`) — same threshold math, filter keeps, tool splits.
- Typo handling ↔ `normalization/llm-typo-fix.ts` (`createLlmTypoFix`, used by
  `modification/preprocess.ts`) — pattern side of typo detection shared where applicable.
- Text splitting semantics ↔ `normalization/text-splitter.ts` — informs the `lines://`
  sub-source design.

Combined cleanup for a typical chapter:

```ts
definePipeline()
  .from('md://raw-chapter.md')
  .subflow('lines://', pipe()
    .subflow('filter://non-blank')
    .subflow('filter://no-url')
    .subflow('filter://no-ads')
    .subflow('filter://no-boilerplate')
    .subflow('filter://no-repetition'))
  .to('md://clean-chapter.md')
```

This composes two sub-source kinds: `lines://` splits the chapter into line envelopes,
`filter://` drops junk lines, result re-joins into the target.

## Split sub-sources — `lines://`, `words://`, `paragraphs://` (related idea)

The cleanup pipelines above assume a family of **split sub-sources**: split one envelope into
N sub-item envelopes (lines, words, paragraphs), run the child pipe (filters, tools), then
re-join on return. One design, parametrized by granularity:

```ts
.subflow('lines://', pipe().subflow('filter://no-url'))
.subflow('paragraphs://', pipe().subflow('filter://no-ads'))
```

Sibling to `batch://`, informed by `text-splitter.ts` semantics. Not a hard dependency of the
filter feature — filters work on any stream today; split sub-sources just unlock the
line/word-level cleanup use cases. Gets its own ideas doc + design when picked up.

## Docs & tooling requirements

- New steering doc `docs/steering/filters.md`, mirroring the tools/waypoint index structure:
  registry, builtin filter table (with `FT###` annotation links), alias table, and links to the
  use-cases doc (`docs/guiding/` use-cases file) — same as `tools.md` ↔ use cases today.
- `pnpm filters` root command — filter catalogue as a Markdown table / `--json` (mirrors
  `pnpm tools`), fed by the `FT###` annotations; add a `filter` annotation kind + category.
- `docs/SKILL.md` update (agent-skill-current hard rule): `.filter()`, `pipe()`, `filter://`
  sub-source, `defineFilter()`/`defineFilterAlias()` builders, mt.json `filters` block;
  bump `skill-version`, run `pnpm --filter=@mt/cli gen:skill`.

## Next steps

- Write `docs/plans/filter.md` design (API-change gate: `.filter()` sugar + `pipe()` + `filter://`
  sub-source + `@mt/filters` package (+ `@mt/common` if dedupe needed) + code-declared aliases +
  `docs/steering/filters.md` index) → user approval → implement.
- Related (separate doc when picked up): split sub-sources `lines://` / `words://` / `paragraphs://`.
