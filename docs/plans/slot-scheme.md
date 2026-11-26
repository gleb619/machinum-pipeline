# `slot://` — templates that wrap a human's plain pipe (git history, metrics)

Status: **DESIGN v5 — awaiting approval** (API-change gate). No code written.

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

`mt init` (and `mt install` if missing) writes `slots/git.ts` once. Two pipes: `gitPipe` is the git
flow, `slotPipe` is the shape of a host whose real source/target are `slot://` placeholders.

```ts
// slots/git.ts — written once by `mt init`; edit freely.
import { definePipeline } from '@mt/core'
import { commitTiming, gitMessageCreator } from '@mt/tools'

const gitPipe = definePipeline({ id: 'pipe-git' })
  .from('git://?branch=main')
  .use(gitMessageCreator)
  .around(commitTiming)
  .to('git://?branch=main&commit=on-close')

const slotPipe = definePipeline({ id: 'pipe-template' }, gitPipe)
  .from('slot://?slot=main')
  // ... the human's steps go here
  .to('slot://?slot=main')
```

What the human writes — a plain pipe, no mention of slots, git or metrics:

```ts
export const translate = definePipeline({ id: 'translate' })
  .from('@book2')    // a slot applies to this WAYPOINT (the source): the interpreter lifts it into slot://?slot=main
  .use(translateTool)
  .to('@chapters')   // same for the target; the template flow wraps it, so it runs as if written by hand
```

How they meet: the interpreter runs the human's pipe through `slotPipe`. `.from('slot://?slot=main')` is
interpreted as the human's `.from('@book2')`, `.to('slot://?slot=main')` as `.to('@chapters')`, and the
`...` is the human's steps (`.use(translateTool)`). `gitPipe` wraps those endpoints (`git://?slot=main`
= git in place around slot `main`) and adds its tail step and interceptor. The result behaves as if the
human had written the git-wrapped version by hand. The `slot` param is the only syntax; `git://?slot=`
carries no path/via, and there is no `+` composite form (being removed from the engine).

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
- **Auto-binding without touching pipes:** `mt.json` `slots.git` can also be
  `{ "from": "./slots/git.ts", "pipelines": ["*"], "exclude": [] }` — `loadRunnable()` then applies the
  template to matching pipes, so sample2's plain pipes need no source change. Order in `mt.json` =
  outermost first. No binding and no 2nd arg = nothing changes.

### 3. The interpreter (definition-time, pure) — `applyTemplate(host, template)`

- Holes: a `?slot=<name>` param on a template `.from/.to` URI (`git://?slot=main`, or bare `slot://?slot=main`
  for a pass-through hole). `<name>` defaults to `meta.slot`. Query other than `slot` → error: holes name a slot, they
  hold no `via`/`path`.
- Fill: the host's real source/target (alias strings kept verbatim, `?slot=` stripped) replace the holes of
  their slot. `git://?slot=main` is resolved to an internal in-place git wrapper around the real URI; the human never writes it.
- Template steps after `.from` are spliced right before the host's root target; template
  `before/after/around` are prepended to the host's; host `id/retry/onError` win.
- Result is an ordinary `Pipeline` (Runner, resume, `mt explain` unchanged).
- Definition-time errors: unknown template name, template with no hole, host without a source/target for
  a declared slot, `slot://` used in a pipe that has no template (neither 2nd arg nor `mt.json` binding).

### 4. Core: `git://?slot=` — repo-aware in-place git wrapper

Same scheme, new mode: `git://` with `slot=` (instead of `via=`) wraps the interpreter-supplied real endpoint in place. The worktree form `git://<path>?via=<scheme>` is unchanged. Composite `a+b` syntax is not used (removed by a parallel task).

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

`slots/metrics.ts`: `.around` hook adds per-target counts/size on top of the **existing**
`MetricsRecorder` (no new store) and publishes a `metrics` bus event so an `events://metrics` pipe can
aggregate. Same file shape and binding as git.

### 6. Ownership

| Piece | Package |
|---|---|
| `applyTemplate`, binding loader, `slot://` alias resolution, in-place `git://` engine bits, journal | `@mt/core` |
| `git://?slot=` mode registration, template source written by init | `@mt/waypoint` (templates) |
| `gitMessageCreator`, `commitTiming` | `@mt/tools` |
| `mt init` / `mt install` file + `mt.json` writes | `@mt/cli` (no new command) |

No new package. Core imports no waypoint.

## sample2 acceptance

`mt.json` gets the `slots.git` binding; **no pipeline file changes**. All four pipes
(`normalization`, `preparation`, `translation`, `filtering`) produce one scoped commit per run with a
generated message; chained reads still see earlier output; `git log -- samples/sample2-practical/chapters`
shows the history; outside a repo, `.mt/history.jsonl` rows.

## Risks / open questions

1. **Default binding.** Auto-committing every run is invasive. Proposal: `mt init` writes git with
   `"enabled": false`, metrics enabled; user flips git on. OK?
2. Host with several targets (fork/subflow): only the root target is wrapped in v1.
3. Pipes run via direct `.run()` outside `loadRunnable()` are not wrapped — documented.
4. Name clash with tool "slots" in `defineTool().with()` — documented distinction.
5. Path-scoped commit includes other uncommitted files inside the same output root — documented.

## Time

Planned: 6h

## Steps

- [ ] T1 core: `applyTemplate` interpreter + `slot://`≡`@alias` resolution + errors + unit tests
- [ ] T2 core: `git://?slot=` in-place source/target: scope, message order, journal fallback, alias-expanded commit check; tests (dirty tree, monorepo subdir, no git, gitignored)
- [ ] T3 core: `mt.json slots` binding loader hooked into `loadRunnable`/`collectPipelines`; globs, exclude, order; tests
- [ ] T4 tools: `gitMessageCreator`, `commitTiming`; waypoint: template sources + metrics template; tests
- [ ] T5 cli: `mt init` / `mt install` write `slots/*.ts` once + `mt.json slots` block (idempotent, no overwrite); tests
- [ ] T6 sample2: add binding only; IT proves one commit per pipe + chained reads; sample1 `pipe12-slots.ts`
- [ ] T7 docs: steering `core/slots.md`, `waypoint` git mode, guiding sample, `docs/SKILL.md` bump + `gen:skill`; `pnpm build:bin` + `smoke:bin`

## Done when

- plain sample2 pipes + one `mt.json` binding → commit per run, nothing else configured
- explicit `definePipeline(cfg, template)` with `slot://book2` behaves identically to the bound form
- `pnpm test`, `lint`, `typecheck`, samples IT, `pnpm ci:local`, skill drift test green
