# Tools registry (`api/tools`, T376)

← [webui.md](../webui.md)

`GET /api/tools` → `{ schemaVersion, tools, warnings }` feeds the Tools registry screen
(`components/src/views/ToolsView.vue`). One row per tool used by a pipeline that the served
`mt.json` declares, sorted by name:

`{ name, source, version, categories, description, cacheable, idempotent, args, usedBy }`

`source` and `usedBy` carry the project-relative `mt.json` spelling of the declaring module, so a
row links straight to the editor (`open-pipeline`) and to `GET /api/pipelines/graph?declared=…`.
`args` are the declared `ToolArg`s normalized to strings (`type`/`default` may be `null`), and
`categories` is the union of every `category([...])` annotation on the tool.

`server/utils/tool-catalogue.ts` builds it with `@mt/core` only: `discoverPipelines()` →
`importPipelineModule()` per entry → `toolsOf()` per exported pipeline, each import wrapped in
`withProjectRootEnv(projectRoot, …)`. `toolsOf()` walks nested subflow/split/batch children and
fork branches (a visited-set stops a self-referencing cycle), and `exportedPipelines()` also
flattens every `defineProcess([...])` export. Steps that carry a tool inline (no `config.tool`) are
skipped, and a tool used by two modules merges into one row that lists both. The `tool(TL###)` annotation
description wins over `Tool.description`; annotations are read with `annotationsOf()`.

This is the same merge as `mt tools list --json` **minus** the `@mt/tools` built-in barrel: the
backend may not import that package (`tests/layers.arch.test.ts`), so a built-in appears only where
a declared pipeline uses it. Import failures are collected into `warnings`
(`<declared>: <message>`) and the module is skipped — a broken pipeline never turns the catalogue
into a 500. A project without declared pipelines answers `{ schemaVersion: 1, tools: [], warnings: [] }`.
