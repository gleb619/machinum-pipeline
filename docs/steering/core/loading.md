# Core — loading and project config

> Part of [the core steering doc](../core.md).

## Loading and project config

### `runnable-loader.ts` — load a pipeline or process module

`loadRunnable(filePath, name?, options?)` imports an absolute path and returns its `Pipeline`
(default export, `mt.pipeline`, or a single named one) or `Process`; `collectPipelines(module)` lists
the pipelines a module offers. `LoadRunnableOptions.cacheBust` is passed through to the module loader.

### `configured-filters.ts` — `mt.json` filters

`parseFiltersConfig(config)` validates `mt.json -> filters`; `loadConfiguredFilters(projectRoot,
config.filters)` resolves them into a project-scoped `GlobalContext.filters` map without touching the
process-wide registry. `registerConfiguredFilters`/`resetConfiguredFilterCache` remain deprecated
compatibility shims. Moved from `packages/cli/src/utils/filters-config.ts` (now a re-export).

### `module-loader.ts` — pipeline module imports

`importPipelineModule(filePath, { cacheBust })` is the one seam for importing user pipeline
modules: the single-file binary installs a loader via `setPipelineModuleLoader()`, everything else
uses `import()`. With `cacheBust` the specifier gets a URL **fragment** (`#mt=<key>`) so an edited
file is re-imported (a query string would be swallowed by bundlers as loader options).
