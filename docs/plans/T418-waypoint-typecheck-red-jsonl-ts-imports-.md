# T418 — waypoint typecheck red: jsonl.ts imports node:fs globSync (TS2305)

## Keywords

Keywords: packages/waypoint/src/jsonl.ts, globSync, node:fs, @types/node

## Goal

pnpm ci:local fails @mt/waypoint#typecheck: src/jsonl.ts(1,28) no exported member globSync. Needs @types/node bump or glob dep.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [x] Reproduce: pnpm --filter=@mt/waypoint exec tsc --noEmit (TS2305 globSync from node:fs in src/jsonl.ts)
- [x] Fix without new runtime behavior change: bump @mt/waypoint @types/node to ^22.0.0 so `node:fs` typings match the
      Node 22 runtime that provides `fs.globSync`; keep the source import untouched (no glob dep, no behavior change)
- [x] Run waypoint tests

## Done when

- `pnpm --filter=@mt/waypoint exec tsc --noEmit` clean and waypoint vitest green
<!-- provenance: row=5bd849bbc472 -->
