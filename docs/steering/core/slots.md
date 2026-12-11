# Core — slot templates

> Part of [the core steering doc](../core.md).

## Slot templates

A **slot template** is a pipeline whose endpoints are *holes*. The interpreter runs a plain host
pipeline inside it at definition time and returns an ordinary `Pipeline` — same Runner,
checkpoints and resume. The host never mentions git, metrics or any other wrapper; the template
owns that flow. Use this instead of `defineComposableTool` slots (those compose *tools*; slot
templates compose *pipelines*).

### `definePipeline(config, ...templates)`

`definePipeline()` accepts any number of template pipelines as extra arguments. They are applied
in declaration order, **outermost first** (see `applyTemplates` below):

```ts
const gitPipe = definePipeline({ id: 'pipe-git' })
  .from('git://?slot=main')
  .use(gitMessageCreator)
  .around(commitTiming)
  .to('git://?slot=main&commit=on-close')

// host: plain IO, no git anywhere
export default definePipeline({ id: 'translate' }, gitPipe)
  .from('@book2')
  .use(translateTool)
  .to('@chapters')
```

The builder applies the templates when it materializes (`.steps` / export), so the module exports
a normal `Pipeline`. A host with **no** template but a `slot://` endpoint fails at definition
(orphan guard); a template itself may keep bare `slot://` holes.

### Holes

A hole is a `?slot=<name>` query param on a template `.from()` / `.to()` URI, in one of two
shapes:

| Shape | Filled with | Notes |
|---|---|---|
| `git://?slot=main` (non-bare) | `git://?slot=main&inner=<encoded host endpoint>` | The scheme parses the reserved `inner=` param; `applyTemplate` adds it and replaces any stale one. Real wrapper schemes (`git://`, future ones) use this. |
| `slot://?slot=main` (bare) | the host endpoint URI verbatim | Pass-through hole: only `?slot=<name>` is accepted — no host, path, fragment or extra query. The host step's `instance` (a Source/Target object) is carried over. |

- The host endpoint may be an `@alias` or a URI string. An optional `?slot=<name>` on the host
  endpoint selects a slot and is **stripped** before the URI is used; everything else stays
  verbatim.
- The default slot name is `main` (`DEFAULT_SLOT`). It is overridable per builder
  (`definePipeline({ defaultSlot: '…' })`) and per binding (`mt.json meta.slot`, see below).
- A template may declare a source hole, a target hole, or both. Endpoints with no hole are kept
  from the template unchanged.

### `applyTemplate(host, template, options?)`

Pure, definition-time. `options.defaultSlot` overrides `main`. Behaviour:

- Fills each declared hole with the host's real endpoint (source/target by position).
- Splices the template **tail** (its steps between `.from` and `.to`) immediately **before** the
  host's root target; the template's own endpoints are discarded after the fill.
- Prepends the template's `before` / `after` / `around` interceptors to the host's (template
  first, so it wraps the host chain).
- The host's `id`, `retry`, `onError` and `envDefaults` win.
- A template may itself have templates: it is read through its unguarded view, so its own
  templates are applied first.

`applyTemplates(host, templates, options?)` applies an array right-to-left so `templates[0]` ends
up on the **outside** (its endpoint is the result's endpoint, its interceptors run first, its tail
sits closest to the target).

`canBindTemplate(host, template, options?)` is the non-throwing probe used by auto-binding: it
returns `false` when the host has no endpoint for a slot the template declares, but still throws
on structural template problems (no hole, malformed hole).

### `mt.json` → `slots` binding

Instead of touching a pipeline file, bind templates in config. `loadRunnable()` /
`collectPipelines()` apply them to matching pipelines, including the children of a process:

```json
{
  "meta": { "slot": "main" },
  "slots": {
    "metrics": { "from": "./slots/metrics.ts", "pipelines": ["*"], "exclude": [] },
    "git": { "from": "./slots/git.ts", "pipelines": ["*"], "exclude": [], "enabled": false }
  }
}
```

| Field | Meaning |
|---|---|
| key (`slots.<name>`) | Config name, used in errors and logs. |
| `from` | Required. Template module path relative to the `mt.json` directory, must stay inside the project tree and end in `.ts`/`.mts`/`.cts`/`.js`/`.mjs`/`.cjs`. |
| `pipelines` | Pipeline-id globs the template applies to. Default `["*"]`. |
| `exclude` | Pipeline-id globs that stay plain. Default `[]`; an exclude match wins over an include. |
| `enabled` | Default `true`. `false` skips loading the module entirely — the opt-in switch for invasive templates such as git auto-commit. |

- **Order is declaration order, outermost first** (`Object.entries` order of the `slots` object).
- A declaration may be a bare path string (shorthand for `{ from, pipelines: ["*"], exclude: [], enabled: true }`).
- `meta.slot` (default `"main"`) supplies the default slot name for every binding.
- Template **export selection**: `slotPipe`, then `default`, then the export named after the file
  (`slots/git.ts` → `git`), then the camel-cased file name, then a single unambiguous pipeline
  export. Several pipelines with no preferred name → error naming `slotPipe`/`default`.
- A host with no endpoint for a declared slot stays plain (same object identity). `enabled: false`
  and non-matching globs change nothing.
- `mt init` / `mt install` write `slots/metrics.ts` + `slots/git.ts` once and add the missing
  `meta.slot` / `slots` keys — see [cli.md](../cli.md). Git ships `enabled: false`.

### Errors (definition time)

| Situation | Error |
|---|---|
| Template has no hole at all | `template '<id>' declares no slot hole` |
| Bare `slot://` hole with host/path/fragment or a query other than `slot` | `slot:// holes take no host/path/fragment, only ?slot=<name>` |
| Host endpoint is itself `slot://` | `only templates declare holes` |
| Host has no source/target for a declared slot (explicit form) | `host pipeline '<id>' has no <role> for slot '<slot>'` |
| Host endpoint belongs to a different slot | names both slots and points at `?slot=<name>` on the host endpoint |
| `slot://` in a pipeline with no template (neither argument nor binding) | orphan guard at materialization |
| Template module missing / no suitable export / malformed `mt.json` | `Invalid mt.json: …` (wrapped by auto-binding) |

### v1 limits

- A host with a root `.to()` wraps that target. A host with no root target whose last root step is a
  `.subflow(...)`/batch step binds the **child's** target instead (sample2 `summary`, `ner`,
  `vocabulary`, `glossary`, `glossaryIndex`, `assemble`): the host source and root steps stay, the
  child gets the template tail before its target and the template interceptors first. A child with
  no target for the declared slot — including one whose only target is the injected
  `batch://return` (`translateTitles`) — keeps the host plain.
- A pipeline run through a direct `.run()` call, outside `loadRunnable()` / `collectPipelines()`,
  is **not** wrapped by `mt.json` bindings; the explicit `definePipeline(cfg, template)` form
  still works because it runs at definition time.
- Single-target hosts only: `fork` branches and subflow children keep their own endpoints.
- The in-place `git://` target commits the inner output root as a pathspec, so other uncommitted
  files inside that same root are included in the commit (documented, by design).
