# @mt/cli

← [Architecture](../guiding/architecture.md)

Path: `packages/cli/`

The `mt` binary. Loads pipelines at runtime via `tsx`/`jiti` — no consumer build step required.
Imports from `@mt/core`, `@mt/waypoint` and `@mt/filters` (both side-effect registrations) only;
`@mt/webui/standalone` is imported lazily for `mt serve` and `@mt/mcp/server` for `mt mcp` (see
[import layers](tech.md#import-layer-rules-enforced)).

## Sections

- [distribution](cli/distribution.md) — distribution and command overview
- [pipeline-loading](cli/pipeline-loading.md) — how pipelines are located and loaded
- [commands](cli/commands.md) — key files, every command, adding a new command, tests

## Constants

Static module-level values live in [`src/constants.ts`](structure.md#per-package-constantsts).
Per-command `USAGE` help blocks stay in their command files.
