# T447 — Monaco must type-check pipelines against the real `@mt/*` declarations

## Keywords

Keywords: studio, monaco, typescript, typings, editor, lsp, api, cache

## Goal

The studio editor types pipeline sources from a hand-written `declare module '@mt/core'` string
(`packages/components/src/panes/editor-typings.ts`). It has drifted from the real DSL
(`definePipeline(name?: string)` vs `{ id }`, `subflow/fork` typed with `PipelineBuilder` where the
API takes `Pipeline`, no `@mt/tools` / `@mt/waypoint` at all), so the editor reports errors that
`tsc` never reports. Serve the real declaration files from the workspace packages and feed them to
Monaco; keep the curated string only as an offline fallback.

## Steps

- [x] `GET /api/editor/typings` (webui): walk `dist/**/*.d.ts` of `@mt/core`, `@mt/common`,
      `@mt/tools`, `@mt/waypoint`, `@mt/filters`; return
      `{ version, etag, files, compilerOptions, packages, bytes }` with a strong `ETag` + `304`,
      cached in memory on a dist-mtime key.
- [x] Register the route in `server/standalone.ts` (Nitro file routing covers dev).
- [x] `lib/editor-typings-api.ts`: fetch once, cache the payload in `localStorage` under
      `mt.editor.typings.v1`, never throw, compare `version`.
- [x] `panes/editor-typings.ts`: keep the curated string as `MT_CORE_TYPINGS_FALLBACK`; export the
      compiler-option names and the `file:///` path helpers.
- [x] `PipelineCodeEditor.vue`: apply the cached payload synchronously, fetch in the background,
      `addExtraLib` every `.d.ts` at `file:///<path>`, set `paths: {'@mt/*': [...]}` so resolution
      works without `directoryExists`, dispose the fallback once real libs land.
- [x] Give the Monaco model a `file:///pipelines/current.ts` URI so the TS worker can resolve
      `file:///node_modules/...`.

## Verification

- Headless check with the repo `typescript` + a Monaco-shaped host (`fileExists`/`readFile`, no
  `directoryExists`): pipe01/02/03/04 of `sample1-tutorial` → **0 diagnostics** (was 6–8 per file).
- Browser (playwright-cli, `:7820`): marker count per file must be 0; reload with the network
  off must still work from the `localStorage` copy.

## Done when

`GET /api/editor/typings` answers JSON (shape test + `@mt/tools` present), the studio applies it,
the fallback string is only used when both the request and the cache miss, and the three sample
pipelines show no Monaco markers.
