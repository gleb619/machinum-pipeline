# `slot://` — templates that wrap a human's plain pipe (git history, metrics)

Status: **IMPLEMENTED** (T1–T6 landed on `feat/slot-scheme`; T7 = docs). Runtime references:
[core/slots.md](../steering/core/slots.md), [waypoint git](../steering/waypoint/git.md),
[tools](../steering/tools/modification.md).

## Keywords

Keywords: slot, slot://, template pipeline, definePipeline, git://, in-place commit, interceptors, around, metrics, mt init, mt.json slots

## Goal

The human writes a plain pipe — real IO, real tools, no mention of git or metrics:

```ts
export const translate = definePipeline({ id: 'translate' })
  .from('@book2')
  .use(translateTool)
  .to('@chapters')
```

`mt init` creates, **once**, a small editable template file. A **template** is itself a pipe: it
holds the git / metrics flow. The interpreter then runs the human's pipe *inside* the template, as if
the human had written the wrapped version by hand — but the human never does.

## Investigation (what exists)

| Fact | Where |
|---|---|
| Builder has `.before/.after/.around`; interceptors wrap every tool invoke and are inherited by nested scopes | `core/src/dsl/builder.ts`, `engine/interceptors.ts` |
| `git://<path>?via=<scheme>` = worktree wrapper of ONE inner scheme+path, rooted at `cwd`; result reaches the tree via ff-merge (skipped when dirty) | `core/src/engine/git-worktree-source.ts` |
| In-place commit: target `?commit=on-close` → `autoCommit(project.root, undefined, [outputPath])`, fixed message, scope = URI path only | `core/src/engine/runner/tools.ts:469`, `engine/git.ts` |
| Composite schemes (`registerComposite`), `@alias` expansion, `mt.json uris` | `core/src/uri/registry.ts` |
| Engine already records per-tool timings (SQLite `.mt/metrics.db`) | `core/src/metrics*.ts` |
| `meta.commitMessage`, git tools | `tools/src/modification/git-tools.ts` |
| `mt init` writes `mt.json`; `mt install` runs `scripts.install`; pipelines load through `loadRunnable()` | `cli/src/commands/{init,install}.ts`, `core/src/runnable-loader.ts` |

**Why today's `git://` is not enough (sample2, monorepo subdir, dir-mode `md://` aliases):**
whole-repo worktree + `cwd` root puts the inner path in the wrong place (G1); one scheme+path cannot
express `@chapters` dir mode (G2); ff-merge is skipped on a dirty tree, so chained pipes never see
earlier output (G3); in-place commit has a fixed message and path-only scope (G4). → core changes in §4.

## Design

### 1. The generated file (once, never overwritten)

`mt init` (and `mt install` if missing) writes `slots/git.ts` once. `gitPipe` is the git flow;
`slotPipe` is the template that `mt.json` binds — its endpoints are holes and it composes `gitPipe`
so the flow's tail step + interceptor survive materialization.

```ts
// slots/git.ts — written once by `mt init`; edit freely.
import { definePipeline } from '@mt/core'
import { commitTiming, gitMessageCreator } from '@mt/tools'

export const gitPipe = definePipeline({ id: 'pipe-git' })
  .from('git://?slot=main')
  .use(gitMessageCreator)
  .around(commitTiming)
  .to('git://?slot=main&commit=on-close')

export const slotPipe = definePipeline({ id: 'pipe-template' }, gitPipe)
  .from('git://?slot=main')
  .to('git://?slot=main&commit=on-close')
```

What the human writes — a plain pipe, no mention of slots, git or metrics:

```ts
export const translate = definePipeline({ id: 'translate' })
  .from('@book2')    // the binding fills the source hole with this endpoint
  .use(translateTool)
  .to('@chapters')   // and the target hole with this one; the template flow wraps both
```

The generated `slots/metrics.ts` uses the other hole form — a bare `slot://?slot=main` pass-through —
because it only adds an interceptor and keeps the host's endpoints untouched.

How they meet: the interpreter runs the human's pipe through `pipe-template`. A template endpoint with
`?slot=<name>` is a hole; `applyTemplate` fills it with the host's real endpoint. The **actual** convention
(implemented) is the reserved `inner=` query param:

- the template keeps its wrapper URI and gains the host endpoint:
  `git://?slot=main` + host `@chapters` → `git://?slot=main&inner=%40chapters`;
- a bare `slot://?slot=main` pass-through hole is replaced by the host endpoint verbatim (the metrics
  template uses this — no wrapper, only an interceptor).

`git://` with `inner=` is the in-place mode: it wraps the host endpoint without relocating IO. The `slot`
param is the only syntax a template author writes; there is no `+` composite form.

```ts
const slotPipe = definePipeline({ id: 'pipe-template' }, gitPipe)
  .from('git://?slot=main')
  .to('git://?slot=main&commit=on-close')
```

### 2. Slot name and binding

- A slot is a **name**. Default name is `main`, set once in `mt.json`:

  ```json
  { "meta": { "slot": "main" },
    "slots": { "git": "./slots/git.ts" } }
  ```

- A host endpoint (explicit 2nd-arg form shown; auto-binding below needs no 2nd arg) belongs to the default slot unless it says otherwise with a URL param, which the
  interpreter strips before resolving the URI:

  ```ts
  definePipeline({ id: 'translate' }, gitPipe)
    .from('@book2')                       // slot "main" (default)
    .to('@chapters?slot=review')          // slot "review": filled into holes named review
  ```

  A template with `git://?slot=review` wraps that endpoint; endpoints of a slot the template
  does not declare are left untouched (plain).
- **Auto-binding without touching pipes:** `mt.json` `slots.git` is
  `{ "from": "./slots/git.ts", "pipelines": ["*"], "exclude": [], "enabled": true }` (a bare path string is
  shorthand) — `loadRunnable()` then applies the template to matching pipes, so sample2's plain pipes need
  no source change. Order in `mt.json` = outermost first; `enabled: false` skips the module, and the
  generated git binding ships disabled. No binding and no 2nd arg = nothing changes.

### 3. The interpreter (definition-time, pure) — `applyTemplate(host, template)`

- Holes: a `?slot=<name>` param on a template `.from/.to` URI (`git://?slot=main`, or bare `slot://?slot=main`
  for a pass-through hole). `<name>` defaults to `meta.slot`. Query other than `slot` → error: holes name a slot, they
  hold no `via`/`path`.
- Fill: the host's real source/target (alias strings kept verbatim, `?slot=` stripped) replace the holes of
  their slot. A non-bare hole appends the reserved `inner=<encoded host endpoint>` param, so
  `git://?slot=main` becomes `git://?slot=main&inner=<host endpoint>` and the `git` scheme resolves it as an
  in-place wrapper; a bare `slot://` hole is replaced by the host endpoint. The human never writes `inner=`.
- Template steps after `.from` are spliced right before the host's root target; template
  `before/after/around` are prepended to the host's; host `id/retry/onError` win.
- Result is an ordinary `Pipeline` (Runner, resume, `mt explain` unchanged).
- Definition-time errors: unknown template name, template with no hole, host without a source/target for
  a declared slot, `slot://` used in a pipe that has no template (neither 2nd arg nor `mt.json` binding).

### 4. Core: `git://?slot=` — repo-aware in-place git wrapper

Same scheme, new mode. A template hole is written `git://?slot=<name>`; `applyTemplate` fills it to
`git://?slot=<name>&inner=<host endpoint>`, and the `git` scheme dispatches on `inner=` (no `via=`) to
wrap the host's real endpoint **in place**. The worktree form `git://<path>?via=<scheme>` is unchanged;
`git://?slot=<name>` alone is a definition-time placeholder that throws if it ever runs. Composite `a+b`
syntax is not used (removed elsewhere).

| Piece | Behaviour |
|---|---|
| Source | passthrough over `inner`; optional `?ref=<rev>` read from a git ref (deferred) |
| Target | `inner` target written **in the working tree** (pipes chain); on close, commit only the inner target's resolved output root |
| Scope | alias expanded, `md://` dir mode = whole root incl. subdirs; pathspec-scoped, never `git add -A`; pre-staged / WIP stays out; works from a monorepo subdir (G1 gone) |
| Message | last written envelope's `meta.commitMessage` > `?message=` > `mt(<pipelineId>): <n> envelopes [run <runId>]` |
| No git | `?onNoGit=journal` (default) appends `{ts,runId,pipelineId,target,count,message}` atomically to `.mt/history.jsonl` = custom history; `fail` errors at open with the cause |
| Failure | `git add/commit` problems (gitignored output, hooks) warn + journal; never fail the run |

Also fixes the old in-place check so `@alias` targets get `commit=on-close` (alias expanded first).

### 5. Metrics template

`slots/metrics.ts`: bare pass-through holes plus `metricsAround` — an `.around` interceptor that times
every tool invocation and publishes a **`metrics`** bus event (`outcome`, `durationMs`, running
`count`/`totalDurationMs`) on top of the existing `MetricsRecorder` (no new store), so an
`events://metrics` pipe can aggregate. Same file shape and binding as git, but `enabled: true` by
default.

### 6. Ownership

| Piece | Package |
|---|---|
| `applyTemplate`, binding loader, `slot://` alias resolution, in-place `git://` engine bits, journal | `@mt/core` |
| `git://` scheme registration incl. `?inner=` dispatch and the `?slot=` placeholder, template source written by init | `@mt/waypoint` (templates) |
| `gitMessageCreator`, `commitTiming` | `@mt/tools` |
| `mt init` / `mt install` file + `mt.json` writes | `@mt/cli` (no new command) |

No new package. Core imports no waypoint.

## sample2 acceptance

`mt.json` gets the `slots.git` binding; **no pipeline file changes**. The binding ships with
`enabled: false` (the sample's outputs are gitignored in this checkout); `tests/slots-git.test.ts` flips
it on in a throwaway git repo. Pipes with a root `.to()` (`extractEn`, `stats`, `split`, `quality`,
`cleanup`) produce one scoped commit per run with a generated message; chained reads still see earlier
output; outside a repo, `.mt/history.jsonl` rows. Pipes that end in a subflow whose child owns the
target stay plain (T460).

## Risks / open questions

1. **Default binding.** Auto-committing every run is invasive. Applied: `mt init` writes git with
   `"enabled": false`, metrics enabled; the user flips git on.
2. Host with several targets (fork/subflow): only the root target is wrapped in v1. **Realized:** pipes
   ending in a subflow whose child owns the target have no root `.to()`, so auto-binding leaves them
   plain (sample2 `summary`, `ner`, `glossary`, `glossaryIndex`, all of `translation`) — T460.
3. Pipes run via direct `.run()` outside `loadRunnable()` are not wrapped — documented.
4. Name clash with tool "slots" in `defineTool().with()` — documented distinction (composable tool slots
   vs pipeline slot templates).
5. Path-scoped commit includes other uncommitted files inside the same output root — documented.

## Time

Planned: 6h

## Steps

- [x] T1 core: `applyTemplate` interpreter + `slot://`≡`@alias` resolution + errors + unit tests
- [x] T2 core: `git://?inner=` in-place source/target: scope, message order, journal fallback, alias-expanded commit check; tests (dirty tree, monorepo subdir, no git, gitignored)
- [x] T3 core: `mt.json slots` binding loader hooked into `loadRunnable`/`collectPipelines`; globs, exclude, order; tests
- [x] T4 tools: `gitMessageCreator`, `commitTiming`, `metricsAround`; waypoint: template sources + metrics template; tests
- [x] T5 cli: `mt init` / `mt install` write `slots/*.ts` once + `mt.json slots` block (idempotent, no overwrite); tests
- [x] T6 sample2: add binding only; IT proves one commit per pipe + chained reads; sample1 `pipe13-slots.ts`
- [ ] T7 docs: steering `core/slots.md`, `waypoint` git mode, guiding sample, `docs/SKILL.md` bump + `gen:skill`; `pnpm build:bin` + `smoke:bin`

## Done when

- plain sample2 pipes + one `mt.json` binding → commit per run, nothing else configured
- explicit `definePipeline(cfg, template)` behaves identically to the bound form
- `pnpm test`, `lint`, `typecheck`, samples IT, `pnpm ci:local`, skill drift test green
