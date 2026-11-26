# CLI — pipeline loading

> Part of [the CLI steering doc](../cli.md).

## Pipeline Loading

`tool.ts` resolves the tool before reading stdin (a bad name must not hang the terminal), then builds a minimal RunContext/ToolContext like the Runner's via the shared `utils/standalone-tool-context.ts` (`loadGlobalContext` + a `tool-<uuid>` runId, checkpoint id `standalone`, stderr logger — also used by `mt tools call`).

`explain.ts` reuses the same `loadRunnable()` selector as `run.ts` (named export → default process → default pipeline → implicit process), so it explains exactly the export `mt run` would execute. It imports the pipeline module (top-level code runs) but reads `mt.json` (+ `imports`) only: no `loadGlobalContext()`, `.env`, vault or Runner. Import-time stdout (`console.log`/`process.stdout.write`) is captured and replayed on stderr, so the command's own stdout stays a single Markdown/JSON document; JSON masks credential-looking `envDefaults` keys/values as `***`.

Both `run.ts` and `resume.ts` use `@mt/core`'s `loadGlobalContext()` plus a local loader:

```typescript
const ctx = await loadGlobalContext(projectRoot) // mt.json + secrets.envFile — same loader as the backend
const runnable = await loadRunnable(pipelineFilePath, pipelineName) // run.ts → Pipeline | Process
// resume.ts: const pipeline = await loadPipeline(pipelineFilePath, state.pipelineId, state.pipelineName)
```

`mt run <file>` resolves the runnable in this order:

1. `--pipeline <name>` — exactly that export, whether it is a `Pipeline` or a `Process`.
2. Default export is a process (`isProcess`) — run it as declared (`mode` from the process).
3. Default export (`mod.default ?? mod.pipeline`) is a pipeline — run **only** that pipeline (an
   id-only legacy object is accepted).
4. Otherwise — no default pipeline/process, so build an **implicit process** from every exported `Pipeline`
   (`isPipeline`: object with a string `id` and a `steps` array), alphabetically, deduped by identity.
   Id: `<file-basename>-process` (e.g. `basic-md-processing-process`), mode `'sync'`. The process is run, not
   awaited from sample code.

A `--pipeline` export that is an id-only legacy object is still accepted. Errors name the missing/invalid
export.

`loadRunnable()` reads the project's `mt.json` slot bindings (`meta.slot` + `slots`, see
[core/slots.md](../core/slots.md)) before returning and wraps every matching pipeline — including the
children of a process export. `mt explain`, `mt agent` and remote runs go through the same loader. A
pipeline started by a direct in-process `.run()` (or by the web UI's `collectPipelines(mod)` without
bindings) is **not** wrapped; the explicit `definePipeline(config, template)` form still works there.

For processes the CLI logs `Starting process: <id> (<n> pipelines, mode: <mode>)`, collects each Runner via
`onRunner` (binding the DuplexLogger run id), pauses every collected Runner on SIGINT, and on success
prints `✅ Process complete.` plus each `pipeline.id -> runId`.

`resume` always reads `.mt/runs/<runId>/state.json` for `pipelineId` (and `pipelineFile`/`pipelineName`
when the file argument is missing). It resolves a named export first, otherwise finds the `Pipeline` whose
`id` equals `pipelineId` among the module exports **including `process.pipelines`**. If the export is a process
without that pipeline it fails with a clear message: a process cannot be resumed as a whole.

The loader uses `tsx`/`jiti` dynamic import — the consumer file is **not** compiled ahead of time. Plain
`import`, `console.log`, and conditionals all work inside pipeline files.

The single-file binary installs its own loader (`@mt/core`'s `setPipelineModuleLoader`, implemented in
`packages/mt/src/pipeline-loader.ts`): it resolves every bare specifier of the pipeline against the
pipeline's own directory and rewrites it to an absolute path, because Bun's compiled-binary resolver
only finds packages whose entry point is `<pkg>/index.js`. The project's own copy of a library
therefore wins over the copy embedded in the binary, and the pipeline id stays the one derived from
the original file.
