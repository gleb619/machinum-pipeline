# Filters registry (`api/filters`, T378)

← [webui.md](../webui.md)

`GET /api/filters` → `{ schemaVersion, filters, warnings }` feeds the Filters registry screen
(`components/src/views/FiltersView.vue`). One row per resolvable `filter://` name, sorted by name:

`{ name, uri, usage, kind, binding, target, description, appliesTo, stateful, params, examples, usedBy }`

`kind` is the origin of the row: `code` (registered by `defineFilter().register()`), `alias`
(`defineFilterAlias()`) or `project` (declared in the served `mt.json -> filters`). `binding` and
`target` are set on project rows (`builtin` → the `filter://<use>` it binds, `module` → `null`);
`params` are the declared `FilterParamSpec`s normalized to strings (`default` may be `null`), and
`stateful` marks a filter built with `.prepare()`.

`usage` spells the parameters out (`filter://gt/<n>`, `filter://no-repetition?min=<number>`), the
same form as `pnpm filters`. `examples` are copyable URIs: the project's own authored spellings
first (in module order, max 3), then one generated concrete URI — required and defaulted path
values plus required and defaulted query options, validated with `resolveFilter()` so the screen
never offers a URI the engine rejects. A row always carries at least `filter://<name>`.

## Merge

`server/utils/filter-catalogue.ts` (`buildFilterRegistry`) merges three sources with `@mt/core` only:

1. the process-wide registry — `listFilters()` and `listFilterAliases()`;
2. the served `mt.json -> filters` block — `readMtConfig()` + `parseFiltersConfig()` for validation,
   then `loadConfiguredFilters(projectRoot, { [name]: raw[name] })` **per entry**, so one broken
   binding costs only its own row;
3. the `filter` steps of the declared pipelines — `discoverPipelines()` → `importPipelineModule()`
   per entry (wrapped in `withProjectRootEnv()`), walking `config.pipeline` / `config.pipelines`
   for nested subflow and fork children.

Steps contribute `usedBy` and the authored example URIs. A named step attributes its URI to
`config.name`, and when `ref.kind === 'filter'` also to the canonical name behind an alias —
`filter://no-noise` therefore shows up on both the alias row and the `loud` row it expands to.
Inline `.filter(predicate)` steps are skipped: their `uri` is `inline:<pipelineId>#<n>` and carries
no catalogue name. A used name with neither a registration nor a declaration becomes a warning
(`filter://ghost: no registered filter or mt.json declaration for this name`), never a row.

## Built-ins come from the entry point

Like `GET /api/tools`, the backend may not import `@mt/filters` (`tests/layers.arch.test.ts` limits
`server/**` to `@mt/core`, `@mt/core/types.js`, `@mt/plugins`, `@mt/router/standalone`). The
difference is the source of truth: the tools catalogue reports only what a pipeline uses, while this
one reports the **whole process registry**, which `mt serve` populates because the CLI entry imports
`@mt/filters` (`packages/cli/src/index.ts`). Serving a project through another entry point that
skips that import shrinks the list to the filters its own modules register — the screen is a
registry snapshot, not a catalogue of the package.

`tests/api/filters-registry.test.ts` therefore asserts through fixture-registered code filters that
mirror the builtin parameter shapes (`tests/fixtures/filters-project/`).

## Failures

Load problems answer in `warnings` and never a 500: `<declared>: <message>` for a pipeline module
that throws on import, `mt.json: <message>` for an invalid `filters` block,
`filters.<name>: <message>` for one unresolvable declaration, plus the unknown-used-name warning
above. `warnings` is de-duplicated; `schemaVersion` is `1`.

Related: [filters.md](../filters.md) (filter model, `defineFilter`, project declarations),
[tools-registry.md](tools-registry.md) (the sibling screen).
