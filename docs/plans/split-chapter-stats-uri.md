# `createSplitChapterTool` stats artefact from a URI alias

Status: **Approved — implemented**.
Scope: `packages/tools/src/normalization/chapter-split.ts` + `sample2-practical` call sites and docs.

## Problem

The split stage reads `schema/stats.json` (written by `writeStats` to `@schema`), but the tool took
only a filesystem path. `sample2-practical` therefore carried sample-local glue
(`lib/config.ts → statsPath()`) that rebuilt the path from `MT_SPLIT_ROOT`. Every new book/project
would need the same code even though `mt.json` already declares
`"schema": "md://./chapters/schema"`.

## Decision summary

| Question | Decision |
|---|---|
| Option surface | `statsPath?`, `statsUri?`, `statsFile?` |
| Precedence | `statsPath` → `statsUri` + `statsFile` → default `@schema` + `stats.json` |
| Resolution time | lazy, at the first invoke (same caching as before) |
| Anchoring | `ctx.run.global.project.root`, never `process.cwd()` (fallback only when absent) |
| Layering | `@mt/core` built-ins only (`registry.expandAliases`, `registry.parse`); no `@mt/waypoint`, no new dep |

## API surface

```ts
export interface SplitChapterToolOptions {
  /** Explicit path or thunk. Highest precedence; unchanged escape hatch. */
  statsPath?: string | (() => string)
  /** Directory URI holding the stats artefact; default `@schema`. */
  statsUri?: string
  /** File name appended inside the resolved directory; default `stats.json`. */
  statsFile?: string
}
```

## Resolution

1. `statsPath` is used verbatim when present (string or thunk).
2. Otherwise `registry.expandAliases(statsUri, ctx.run.global.settings)` expands `@schema` through
   mt.json `uris` (and code-registered aliases), chained, with core's existing errors.
3. `registry.parse(expanded).path` gives the scheme-relative path; plain absolute/relative values
   skip parsing and are used directly.
4. `resolve(ctx.run.global.project.root, path)` anchors the path at the project root. When
   `project.root` is absent (unit-test contexts only) the fallback is `process.cwd()`.
5. The stats file name is appended unless the resolved path already ends with `statsFile` or `.json`.

A missing alias surfaces an actionable `Error` naming the URI, the mt.json snippet
(`"uris": { "schema": "md://./chapters/schema" }`) and the `statsUri` / `statsPath` overrides.

## Sample changes

`normalization.ts` and `filtering.ts` call `createSplitChapterTool()` with no arguments. `statsPath()`
stays in `lib/config.ts` for the quality stage (`readStatsArtifact`). Fixture `mt.json` files that
redirect the split root declare a `schema` alias pointing at `<outRoot>/schema`.
