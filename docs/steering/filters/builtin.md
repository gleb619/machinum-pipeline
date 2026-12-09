# Filters — builtins, aliases, mt.json, catalogue tooling

> Part of [the filters steering doc](../filters.md).

## Builtin filters

Source of truth: `packages/filters/src/*.ts` (`defineBuiltinFilter()` records, `FT###` sealed
annotations). Render the live table with `pnpm filters` (needs `pnpm build`); `pnpm filters --json` for
machine output.

| FT | Name | Usage | Applies to | Params | Behaviour | Source |
|---|---|---|---|---|---|---|
| FT001 | `odd` | `filter://odd` | number | — | Keeps odd integers; drops non-integer and non-numeric items | `numeric.ts` |
| FT002 | `even` | `filter://even` | number | — | Keeps even integers; drops non-integer and non-numeric items | `numeric.ts` |
| FT003 | `gt` | `filter://gt/<n>` | number | `n` path | Keeps numbers greater than `n`; drops non-numeric items | `numeric.ts` |
| FT004 | `lt` | `filter://lt/<n>` | number | `n` path | Keeps numbers less than `n`; drops non-numeric items | `numeric.ts` |
| FT005 | `between` | `filter://between/<range>` | number | `range` path (`a..b`) | Keeps numbers inside `a..b` (inclusive); drops non-numeric items | `numeric.ts` |
| FT006 | `non-empty` | `filter://non-empty` | exchange | — | Keeps non-empty values (drops `null`, blank strings, empty arrays; `0` / `false` stay) | `non-empty.ts` |
| FT007 | `matches` | `filter://matches/<pattern>` | string | `pattern` path | Keeps strings matching the regex; drops non-string items; an invalid pattern is a `TypeError` | `matches.ts` |
| FT008 | `id-starts` | `filter://id-starts/<prefix>` | exchange | `prefix` path | Keeps exchanges whose `id` starts with `prefix` | `id-starts.ts` |
| FT009 | `non-blank` | `filter://non-blank` | string | — | Drops empty and whitespace-only strings; drops non-string items | `non-blank.ts` |
| FT010 | `no-url` | `filter://no-url` | string | — | Drops URL lines (bare links, image links, invites, link-heavy lines); drops non-string items | `no-url.ts` |
| FT011 | `no-ads` | `filter://no-ads` | string | — | Drops ad/patronage banner lines (patreon, ko-fi, "advanced chapters at", "visit our site"); drops non-string items | `no-ads.ts` |
| FT012 | `no-boilerplate` | `filter://no-boilerplate` | string | — | Drops site-reader boilerplate ("chapter end", "report mistakes", previous/TOC/next nav); drops non-string items | `no-boilerplate.ts` |
| FT013 | `no-repetition` | `filter://no-repetition?min=<number>` | string | `min` query (default 8, ≥ 1) | Drops character-spam lines (tiny alphabet repeated, e.g. `AAAAAAAA`, `AHAHAHAH`, `-------`); drops non-string items | `no-repetition.ts` |
| FT014 | `no-typo-symbols` | `filter://no-typo-symbols` | string | — | Drops lines made of mojibake, replacement characters, Zalgo marks or emoji/punctuation walls; drops non-string items | `no-typo-symbols.ts` |
| FT015 | `min-length` | `filter://min-length/<n>` | string | `n` path (≥ 0) | Keeps strings at least `n` characters long (UTF-16 code units); drops non-string items | `length.ts` |
| FT016 | `max-length` | `filter://max-length/<n>` | string | `n` path (≥ 0) | Keeps strings at most `n` characters long (UTF-16 code units); drops non-string items | `length.ts` |
| FT017 | `chapter-longer-than-avg` | `filter://chapter-longer-than-avg?factor=<number>` | string | `factor` query (default 1.5, ≥ 0) | **`prepare`**: keeps chapters whose body exceeds `factor ×` the stream mean; drops non-text items | `chapter-longer-than-avg.ts` |
| FT019 | `chapter-min-length` | `filter://chapter-min-length` | string | — | **`prepare`**: resolves the chapter threshold (env `MT_MIN_CHAPTER_CHARS` → mt.json `filter.minChapterChars` → `DEFAULT_MIN_CHAPTER_CHARS`, 200) before the first decision; keeps strings at least that length; drops non-string items; a present invalid value throws | `length.ts` |
| FT020 | `gate` | `filter://gate/<active>[?artifact=<uri>&force=<boolean>]` | exchange | `active` path; `artifact`, `force` query | **`prepare`**: reads the gate artifact (variable `gate` → `meta.gate` → URI → env → settings) and keeps the whole stream when `verdict === active` or forced; drops everything otherwise; logs one INFO line and emits `gate` | `gate.ts` |

Export names are the camelCase symbols in the last column's file (`nonEmpty`, `noTypoSymbols`, ...) -
one definition record per filter, re-exported by `packages/filters/src/index.ts`.

`chapter-longer-than-avg` measures the body without its leading H1 via `@mt/common` (`bodyCharsOf`,
`meanLength`, `thresholdOf`, `exceedsThreshold`) - the same measure `@mt/tools` uses to mark chapters
oversized. The boundary is strictly greater (a chapter exactly at `factor × mean` drops); an empty or
text-free segment yields a zero threshold, so only an empty chapter drops. Batch packages contribute all
their members to the mean.

## Builtin aliases

An alias is a name in the filter namespace that expands to another `filter://` URI before resolution -
transparent, no engine node, no runtime cost. Builtin aliases are declared one per file in
`packages/filters/src/` (`series-filter.ts`), registered through `defineBuiltinFilterAlias()` and listed
in `BUILTIN_FILTER_ALIASES` (`index.ts`), never inline in another module.

| FT | Alias | Target | Why | Source |
|---|---|---|---|---|
| FT018 | `series-filter` | `filter://chapter-longer-than-avg?factor=1.5` | Readable name for the series-split use case: keep oversized chapters so a split tool ([UC056](../../guiding/uc.md)) breaks them into parts | `series-filter.ts` |

`SERIES_FILTER_TARGET` is the one constant both the alias and its tests use. Filter aliases are the same
transparent-alias mechanism as tool/waypoint/scheme aliases ([UC085](../../guiding/uc.md)), just in the
filter namespace.

## mt.json `filters` block

`mt.json -> filters` declares project-scoped names in the `filter://` namespace. Each declaration is
resolved by `loadGlobalContext()` into `GlobalContext.filters`; it is **never** written into the
process-wide code registry, so two projects served by one `mt serve` process cannot see each other's
filters. `mt run` loads the pipeline module before `loadGlobalContext()` (CLI order), so
`.subflow('filter://<name>')` is a `pending` ref at definition time and resolves at step
initialization (and in `mt explain`). That ordering is why an entry point that imports a pipeline
module needs no filter-registration step: `mt run` (local and `--remote`), `mt resume`, `mt explain`
and `mt install` resolve the project's filters through the context they load, the webui
`runs/start`/`install` routes and the MCP `pipelines.run`/`tools.invoke` handlers do the same, and the
graph/explain path resolves them inside `buildExplanation()`. The CLI shim
(`packages/cli/src/utils/filters-config.ts`) still imports `@mt/filters` for its side effect, so a
`kind: "builtin"` entry can name any builtin without the pipeline module importing the package;
`mt serve` and `mt mcp` get that builtin set from the CLI entry point instead of the shim.

```json
{
  "filters": {
    "short": { "kind": "builtin", "use": "min-length", "n": 200 },
    "big": {
      "kind": "builtin",
      "use": "chapter-longer-than-avg",
      "factor": 2,
      "describe": "Chapters over 2x the stream average"
    },
    "inside": { "kind": "builtin", "use": "between", "range": { "from": 10, "to": 50 } },
    "title-only": { "kind": "module", "from": "filters/title-only.ts" }
  }
}
```

The config key **is** the exposed name (validated against `FILTER_NAME_PATTERN`), so `filter://short`
and `filter://title-only` resolve to it. A key that collides with a code-registered filter or alias is
a hard error (`filters.<name>: filter '<name>' is already registered; duplicate names are not
allowed`) - no silent shadowing. Repeated loads are idempotent and never mutate the registry; the same
name in two projects is isolated by their own `GlobalContext`.

**`kind: "builtin"`** (a project-scoped binding of the target filter):

- `use` is required: the registry name of an already registered code filter (`kind`, `use`,
  `describe` plus any other key). An unknown `use` fails with `unknown filter '<use> — no registered
  filter with that name`, so the builtin set must already be in the process.
- Every remaining top-level key is a parameter of that filter: `string`, finite `number`, `boolean`, or
  a `{ "from": n, "to": n }` object for a `range`. Unknown key -> `filter '<use>' has no parameter
  '<key>'` (`(it takes no parameters)` when the target declares none); a missing required path param
  -> `filter '<use>' requires parameter '<name>'`; skipping an earlier path param and supplying a
  later one -> `path parameters must be supplied in order`.
- Values are percent-encoded into `filter://<use>/<path>?<query>` and validated with `resolveFilter()`
  (coercion, defaults, `min`/`max`) at load. The binding then carries those values as defaults, so
  `filter://short` resolves with the config params and an explicit URI param still wins.

**`kind: "module"`** (a new project-scoped filter):

- `from` is required and must be relative to the mt.json directory, stay inside the project tree
  (absolute paths and `..` escapes are rejected), and end in `.ts`/`.mts`/`.cts`/`.js`/`.mjs`/`.cjs`.
  Only `kind`, `from`, `describe` are allowed - parameters are not valid for this kind.
- Loaded through the pipeline-module loader (`importPipelineModule()`); a load failure is reported as
  `filters.<name>.from: cannot load '<from>': <reason>`.
- The default export is either a predicate function, or an object `{ when | predicate, prepare?, params?,
  appliesTo?, description? | describe? }` (exactly one of `when`/`predicate`/`prepare`). Module-level
  `description`/`params`/`appliesTo` exports are read as fallbacks; `describe` in the config wins over the
  module's own description. `params` entries are validated (`name`, `in: path|query`,
  `type: string|number|boolean|range`), `appliesTo` must be one of `number|string|exchange`.
- `describe` (either kind) is catalogue text only - it never changes behaviour.

## Catalogue tooling

| Command | What |
|---|---|
| `pnpm filters` | Markdown catalogue of `packages/filters/dist` definition records (one row per builtin: `FT ID`, name, usage, export, `appliesTo`, path params, query params, description, source) plus the alias table. Read-only, needs `pnpm build` first; dev-only, never shipped in the `mt` binary. |
| `pnpm filters --json` | Same data as `{ filters, aliases }` JSON. |
| `pnpm annotations --kind filter` | Every `FT###` record from the annotation registry (core, waypoint, tools, filters and CLI command modules are imported for side effects). |

`scripts/filters.ts` reads each definition's `filter` annotation with `annotationOf()`, because
registry entries are frozen. `scripts/annotations.ts` lists the records by kind. Both catalogues fail
loudly on a missing or duplicate `FT###` id.
