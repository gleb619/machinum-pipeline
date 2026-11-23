# Split sub-sources — design ideas (draft)

Status: DRAFT / brainstorming. Not approved. No code yet.

Related: [filter-ideas.ignore.md](./filter-ideas.ignore.md) (the filter feature; the cleanup
pipeline example there assumes a rejoin this doc designs). Task T330.

## Problem

The cleanup use case is: take **one** chapter envelope, split it into lines, drop the junk
lines, and write back **one** chapter with the junk removed.

```ts
definePipeline()
  .from('md://raw-chapter.md')
  .subflow('lines://', pipe()
    .subflow('filter://non-blank')
    .subflow('filter://no-url'))
  .to('md://clean-chapter.md')
```

The split machinery exists. The **rejoin** does not: today the split-form subflow runs the
child as a side branch and the parent envelope passes downstream **unchanged** — the cleaned
lines never reach the parent. The child can publish them into an entity buffer
(`.to('lines://ladder')`), but then the parent envelope is gone and the pipeline needs a
second stage to read the buffer back.

So the deliverable of this doc is the missing half: **split → child pipe over sub-item
envelopes → rejoin**, as one parametrized mechanism that is a sibling of `batch://`.

## Baseline — what exists today (verified)

**Splitter registry** — `packages/core/src/uri.ts:60` `registerSplitter(scheme, splitter)`;
the interface is `Splitter<O>` (`packages/core/src/types/pipeline.ts:106`):
`{ name, split(env: Exchange<unknown>, ctx?: SplitterContext): O[] | Promise<O[]> }`.
`SplitterContext` is just `{ run }` (`packages/core/src/types/contexts.ts:99`), so a splitter
can read run settings the way a tool does.

**Registered splitters** — `@mt/tools` registers `chunks`, `paragraphs`, `lines`, `words`,
`tokens` (`packages/tools/src/normalization/entity-splitters.ts:240-244`) and `series`
(`packages/tools/src/normalization/text-splitter.ts:393`). Resolution accepts `paragraphs://`,
`paragraphs://ladder` and `#paragraphs`; bare `paragraphs` is rejected
(`packages/core/src/uri.ts:75-108`).

**Split-form subflow** — `.subflow('<scheme>://', pipe)` pushes an internal `split` step
(`packages/core/src/dsl.ts:544-556`; config `{ splitter, splitterType, pipeline }`, the child
gets `void://` injected when it has no target, `dsl.ts:200`). The Runner implements it in
`splitSubflowStream` (`packages/core/src/engine/runner.ts:779`):

- 1→N fan-out of the parent envelope into child envelopes (`fanOut`, `runner.ts:152`);
- child ids are **positional** — `${parentId}.${n}` — and the child inherits the parent's
  `meta` plus `parentId`, and the parent's variables minus `item`/`batchMembers`;
- the child runs as a **synchronous side branch** in lockstep: the children of one parent are
  fully processed before the parent continues;
- the parent envelope is yielded **unchanged** (`runner.ts:863`) — the split is not a
  transformation of the parent stream;
- one checkpoint node for the whole step: `<stepId>/split-branch`;
- a child with an explicit `.to('<scheme>://<ns>')` is a **sink** that publishes into a
  process-local entity buffer (`packages/waypoint/src/entity-buffers.ts`) — reset at stage
  start, append per envelope, never checkpointed. The next stage reads it back with
  `.from('<scheme>://<ns>')`.

**Source-level split** — `md://file.md?split=lines|paragraphs|chunks`
(`packages/waypoint/src/md.ts:121,155-182`) splits at the **source**: the parent stream
carries the sub-items as envelopes (ids `md:<file>.0`, `.1`, …), and the file-mode `md://`
target appends `${item}\n` per envelope (`md.ts:244,395`). That append is a de-facto rejoin —
with the separator hard-wired to `\n` and the parent envelope lost.

**Batch is the fan-in twin and the only mechanism with a commit path** — `batch://group`,
`batch://members`, `batch://return` child-side views plus `BatchScope`
(`packages/core/src/batch-scope.ts`): the group result's changed variables are stamped on every
member, an array payload of matching length is zipped onto the members by index, and an
explicit member commit by id wins over the zip. Scope state lives in memory only.

**What is missing** — nothing writes a child's result back into the parent envelope.

## Three routes to "split → transform → rejoin"

| Route | Shape | Status | What you lose |
|---|---|---|---|
| **A — source-level split** | `md://f.md?split=lines` → filters on the parent stream → `md://out.md` appends | works today | parent envelope identity; cardinality N; separator fixed to `\n`; the split happens before the transform |
| **B — side branch + entity buffer** | `.subflow('lines://', pipe.to('lines://ns'))` → next stage `.from('lines://ns')` | works today | parent envelope; the buffer is process-local and never checkpointed; a second stage for one logical transform |
| **C — split with rejoin into the parent** | `.subflow('lines://?join=inline', pipe)` → the parent envelope comes back with the joined payload | **designed below** | — |

Proposal: **C** as the mechanism, **A** kept as the flat escape hatch (it is one line and
needs no rejoin). B stays as-is for pipelines that deliberately publish entities into a
ladder buffer — it is the "creational" mode of the same splitter.

## The family

The ladder rungs registered today: `chunks`, `paragraphs`, `lines`, `words`, `tokens` — plus
`series` (document-aware: it parses the markdown, emits numbered `ChapterDoc` parts, or
returns the original markdown as one item when the chapter is small).

The units differ in what they preserve:

| Unit | Primitive | Blanks | Trims | Offsets |
|---|---|---|---|---|
| `lines` | `splitLineUnits` (`packages/core/src/text-split.ts:64`) | dropped | yes | no |
| `paragraphs` | `splitParagraphUnits` (`text-split.ts:54`) | dropped | yes | no |
| `sentences` | `splitSentenceUnits` (`text-split.ts:74`) | dropped | yes | no |
| `words` | `tokenizeWords` → `LineWord` entities | n/a | yes | no (spans exist elsewhere) |
| `chunks` | `splitIntoChunks` (token budget) | n/a | yes | no |
| `tokens` | `tokenizeChunkDetailed` | n/a | yes | no |

`sentences://` does **not** exist yet, but `splitSentenceUnits` does — a `sentences` splitter is
a small registration, and a `sentences` entry in `LADDER_BUFFER_SCHEMES`
(`packages/waypoint/src/entity-buffers.ts:41`) if the buffer rung is wanted too.

The family in one line: **`lines://`, `words://`, `paragraphs://`, `sentences://`** (new) —
with `chunks://`/`tokens://` as the token-budget siblings.

## The sub-item envelope contract

Filters and tools should be written once, not once per unit. Today they cannot be: the
payload shape differs per unit — `paragraphs`/`lines`/`words`/`chunks` put an **entity
object** into `item` (`Paragraph`, `ParagraphLine`, `LineWord`, `Chunk` —
`entity-splitters.ts:119-238`), while `series` puts a plain string. `fanOut` copies the
payload verbatim, so a predicate has to know the unit to read `env.item.text` vs `env.item`.

Proposed uniform shape for the rejoin path:

```ts
Exchange {
  id: `${parentId}.${index}`,                  // positional, as today
  meta: {
    ...parentMeta,                             // filePath, chapterId, …
    parentId,
    split: { unit: 'lines', index: 0, count: 42, start?: 0, end?: 17 },
  },
  variables: <parent variables>,
  item: '<the payload text>',                  // always a string
}
```

The entity metadata moves into `meta.split`; `item` is the payload text for every unit.
Legacy splitters keep their entity payload (existing pipelines depend on it) — the uniform
contract is opt-in for the rejoin path. Which flag marks the opt-in is an open question
(a `?contract=v2` query, a separate scheme family, or a new `defineSplitter()` variant).

## Parametrized design — split → child pipe → rejoin

One shape, parametrized by unit and join options:

```ts
definePipeline()
  .from('md://raw-chapter.md')
  .subflow('lines://?join=inline&sep=%0A', pipe()
    .subflow('filter://non-blank')
    .subflow('filter://no-url')
    .subflow('filter://no-ads'))
  .to('md://clean-chapter.md')
```

Three phases:

1. **Split** — the registered splitter produces the sub-items of the parent envelope; the
   child envelopes follow the contract above and enter the child pipe in order.
2. **Child pipe** — runs per sub-item, synchronously, in lockstep (today's behavior). The
   child is a normal pipeline: filters, tools, `.tap()`, even a nested `.subflow()`.
3. **Rejoin** — the engine collects the surviving sub-item payloads of that parent and joins
   them; the parent envelope's `item` is replaced by the joined payload. The parent keeps its
   `id`, `meta` and `variables`; cardinality stays 1→1.

### Join modes (`join=`)

| Mode | Meaning |
|---|---|
| `inline` | the parent envelope's `item` becomes the joined payload (the rejoin) |
| `emit` | today's behavior: the parent passes through unchanged; the child publishes into an entity buffer (needs an explicit `.to('<scheme>://<ns>')`) |
| `replace` | the parent envelope is **replaced** by the sub-item envelopes (1→N in the parent stream) — the rejoin becomes the target's job (route A generalized to any stream) |

Default: `inline` for the new family, `emit` for the existing schemes until the rejoin is
proven. The URI query is currently dropped by the resolver (`uri.ts:75-87` keeps the scheme
only), but the raw URI is stored in the step config as `splitterType` (`dsl.ts:553`), so the
options have a place to live.

### Separator (`sep=`)

Percent-encoded (`%0A` = `\n`), default per unit: `lines` → `\n`, `paragraphs` → `\n\n`,
`sentences` → ` `, `words` → ` `, `chunks` → `\n\n`. `sep=source` = re-derive the separator
from the source text (only possible with offsets — see open questions).

### The split scope (child-side views)

Mirror of `BatchScope`, so the child can work with the group as a whole and can override the
engine's join:

- the Runner creates a `SplitScope` for the split step and puts it in the nested
  `RunContext.splitScope` (like `RunContext.batchScope`);
- `split://group` — the current parent's sub-items as **one** exchange (`item` = array of
  payloads);
- `split://return` — commit a result back to the parent envelope: an explicit rejoin with a
  child-chosen payload (the engine's join is the default; an explicit commit wins);
- `split://group|return` are **child-side only** — in the subflow *source* position they are a
  `TypeError` (same rule as `batch://group|members|return`, `dsl.ts:568`).

The scope must know where one parent's group ends and the next begins. The child's stream is
**continuous** across parents (one nested run for the whole step), so the boundary is only
visible through the `parentId` in the child meta — fragile. The Runner knows the boundary
(it produced the groups), so the scope should be fed from the Runner side rather than guessed
from the meta.

### Rejoin rules

- The join is **atomic**: the parent envelope is emitted only after all of its sub-items are
  processed and joined (today's lockstep already guarantees the ordering).
- A dropped sub-item simply does not appear in the join (that is the whole point of the
  cleanup use case).
- If the child drops **all** sub-items: the parent survives with an empty payload and a WARN
  log line — dropping the parent silently would lose the document. Alternative: `?onEmpty=drop`.
- The child's committed payload (`split://return`) replaces the engine join entirely — the
  child may reorder, merge, or produce something structurally different.

## Interaction with filters (per-member semantics)

- Inside the split child the stream carries **one envelope per sub-item**, so a filter sees
  one sub-item at a time: the per-member rule of the filter design (predicate applied per
  member of `items[]`) is trivially the per-envelope case here. A dropped sub-item is missing
  from the join; there is no zip and no length mismatch (unlike `batch://`'s array zip).
- The **placement** of the filter changes the meaning, and that must be documented in the
  filter steering doc:
  - filter **inside** the split child → per sub-item drop (junk lines removed, document kept);
  - filter **outside** the split → whole-envelope drop (the document is dropped entirely).
- **Batches inside a split child**: a batch-shaped envelope carries `items[]`; inside a split
  child the envelopes are single-item, so the batch branch of the filter predicate does not
  trigger — unless batch and split are combined (see below).
- **Stateful filters** (`prepare(stream)` in the filter design) inside a split child: the
  child's stream is continuous across parents, so `prepare` sees sub-items from *many*
  parents, not one document. A filter that needs per-document state (`chapter-longer-than-avg`)
  must reach for `split://group` instead of the raw stream. This is a real contract change for
  the filter design and must be reconciled there (T316), not silently here.
- A filter that **mutates** the sub-item payload (rewrite, translate) is the rejoin's main
  producer: the joined text is the concatenation of the mutated payloads.

## Checkpoint & resume

- Today: **one** checkpoint node for the whole split step (`<stepId>/split-branch`,
  `runner.ts:790`) — not one per parent. The parent's own downstream progress (the source
  cursor advancing on target writes) is what makes the run resumable.
- The split state (sub-items, group boundaries, the join buffer) is **in memory only, never
  persisted** — the same rule as the batch scope: "scope work is re-done, not restored". After
  a crash the parent is re-split from the source, the child replays, the join recomputes.
- The join must therefore be a **pure function** of the child's outputs. It is — unless the
  child's tools are non-deterministic (LLM calls): a replay then produces different
  sub-items, exactly like the batch scope's replay. State this in the steering doc rather than
  promising determinism.
- Memory: the join buffers all of a parent's sub-items. A huge chapter means a big buffer →
  propose `?max-items=N` and fail loudly above the cap instead of silently ballooning.
- Per-parent checkpoint nodes (`<stepId>/split-branch/<parentId>`) would need lazy creation
  (the parent is unknown when the node is created) — proposal: keep one node per step.

## Interplay with `batch://`

`batch://` is fan-**in** (envelopes → packages); the split is fan-**out** (envelope → units).
They are orthogonal axes and both compose — in both orders:

- **split inside batch** — the batch package envelope carries `items[]`; a splitter applied to
  it must decide what it splits (the package payload? each member?). Proposal: **reject** —
  a splitter expects one payload. Use `batch://members` first to get member envelopes, then
  split each. A clear error beats a silent N×M explosion.
- **batch inside split** — the split child's sub-item stream is grouped into packages
  (`batch://?size=5`) and the batch child commits per member; the rejoin then joins the
  patched sub-items. This is the LLM-friendly shape (translate 5 lines per call) and it is the
  reason the two scopes should compose rather than exclude each other. The batch scope's
  `result()` returns patched member envelopes into the split child's stream, so the split
  scope sees them as sub-item envelopes — worth verifying against the nesting rules.
- **Both scopes in one nested run**: the scopes are per step (`RunContext.batchScope` for the
  batch step, `RunContext.splitScope` for the split step); the inner scope commits into the
  outer scope's stream. A design check, not a blocker.

## Observability

- Per-split counters: `subitems`, `dropped`, `joined`, `bytes` — an INFO line at the end of
  the split step, plus the counts in the run report JSON (mirrors the filter design's
  `kept`/`dropped` counters).
- Per dropped sub-item: DEBUG with `{ parentId, index, reason }`.
- A dropped-everything parent: WARN (the document became empty).

## Open questions

1. **Offset mapping** — do sub-items carry their source offsets (`start`/`end`)? Today's
   splitters **trim and drop blanks**, so the original text is *not* recoverable from the
   sub-items: a join of the survivors is a re-concatenation, not "the original text minus the
   dropped parts" (blank lines, indentation and the whitespace around a dropped item are
   lost). Two candidate fixes: (a) an offset-preserving splitter variant
   (`?keep=blank`, `?trim=false`) and a splice join at the recorded offsets; (b) keep the
   plain concatenation and document the difference. (a) is more faithful but changes the
   payload semantics of every splitter.
2. **Id stability of sub-items** — today's child ids are positional (`${parentId}.${n}`).
   Dropping a sub-item does not shift the survivors' ids (good). But an inserted sub-item, a
   non-deterministic splitter (`series` returning one item or N), or a re-run with a different
   splitter yields different ids for the same content. Is the identity **position** or
   **content**? Proposal: keep the positional id (map keys, checkpoint paths) and add
   `meta.split.index` plus a content-derived key for cross-referencing.
3. **Rejoin separator handling** — where does the separator live (URI query, per-unit
   default, or the child's commit)? And what happens to the whitespace *around* a dropped
   item — is it dropped with the item or kept? This is the difference between (a) and (b) in
   question 1.
4. **Interplay with `batch://`** — can a splitter run on a batch envelope (`items[]`)? Proposal:
   no — reject with a clear message. Also: does the batch scope's per-member commit land in
   the split scope's join as expected?
5. **Item shape** — entity object vs plain string payload. The uniform contract above is a
   breaking change for existing splitter pipelines; how is it opted into?
6. **Who joins** — the engine (default) or the child (explicit `split://return`)? Proposal:
   engine default, child override.
7. **Empty result** — parent survives with an empty payload (WARN) or is dropped
   (`?onEmpty=drop`)?
8. **Stateful filters inside a split child** — the child's stream spans many parents, so
   `prepare(stream)` is not per document. Reset the child stream per parent (changes the
   lockstep design) or route per-parent state through `split://group`?
9. **Group boundaries** — the scope is fed by the Runner (robust) vs detected from
   `meta.parentId` in the child stream (fragile)?
10. **Checkpoint granularity** — one node per step (today) vs one per parent (lazily created)?

## Decisions (proposed)

1. **Rejoin is the missing half** — the split-form subflow keeps its side-branch shape; the
   new part is the join back into the parent envelope (`join=inline`).
2. **Three join modes** — `inline` (rejoin into the parent), `emit` (today's behavior),
   `replace` (the parent is replaced by the sub-items).
3. **Parent keeps its identity** — a rejoined parent keeps its `id`, `meta` and `variables`;
   only `item` changes. Cardinality stays 1→1.
4. **The family** — `lines://`, `words://`, `paragraphs://`, `sentences://` (new), with
   `chunks://`/`tokens://` as the token-budget siblings; one parametrized mechanism, not one
   mechanism per unit.
5. **Join options live in the split URI query** — `join=`, `sep=`, `max-items=`, `onEmpty=`;
   the resolver currently drops the query, but the raw URI is kept in the step config.
6. **A split scope, not a guess** — the Runner creates the scope and feeds it the group
   boundaries; `split://group` and `split://return` are child-side only (a `TypeError` in the
   source position, like the batch views).
7. **The engine joins by default, the child can override** — an explicit `split://return`
   commit wins over the engine join.
8. **Per-sub-item filters, not per-envelope** — inside the split child a filter drops one
   sub-item; outside it, a filter drops the whole document. Documented in both steering docs.
9. **Split state is never persisted** — the scope and the join buffer are in memory; a
   resume re-splits and replays, exactly like the batch scope.
10. **The join is pure** — it is a function of the child's outputs; non-deterministic tools
    make the replay non-deterministic, and that is documented, not fixed.
11. **A splitter never runs on a batch envelope** — `items[]` in, splitter = error.
12. **Source-level split stays** — `md://?split=lines` (route A) remains the flat escape
    hatch for pipelines that do not need the parent envelope back.

## Docs & tooling requirements

- `docs/steering/core.md` — the split-form section gains the rejoin semantics, the join
  modes, the scope views and the checkpoint rules.
- `docs/steering/filters.md` (from the filter design, T316) — per-sub-item vs per-envelope
  drop semantics, and the `prepare` contract inside a split child.
- `docs/SKILL.md` — new URI surface (`join=`, `sep=`, `split://group|return`) → bump
  `skill-version` + date, run `pnpm --filter=@mt/cli gen:skill` (agent-skill-current rule).
- `pnpm tools` / `pnpm annotations` — no new tool kind; a `sentences` splitter would want an
  annotation like the other registry entries (the splitters are not annotated today).

## Next steps

- Write `docs/plans/split-subflows.md` — API-change gate: the `join=`/`sep=` query, the
  `split://` child views, the split scope and (maybe) a `sentences` splitter → explicit user
  approval → implement.
- Flag to the filter plan (T316): the cleanup example in `filter-ideas.ignore.md` assumes a
  rejoin that does not exist yet — either the plan links here or it uses the buffer route (B).
- Settle question 1 (offsets) first: the answer decides whether the join is a splice or a
  concatenation, and that decision shapes the whole API.
