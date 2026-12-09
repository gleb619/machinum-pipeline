# T345 — mt inspect reports no filter step stats

## Keywords

Keywords: packages/cli/src/commands/inspect.ts, packages/webui/server/routes/api/runs/[id]/inspect.ts, packages/core/src/event-bus.ts, packages/core/src/engine/runner, step-done, filter kept dropped stats, events.jsonl, run.log

## Goal

Runner emits step-done stats `{filter, kept, dropped}`; inspect and run.log surfaces never show them.

Deliver: the filter-step counters the Runner already emits on `step-done` become visible in both inspect
surfaces — `mt inspect <run>` (CLI, `packages/cli/src/commands/inspect.ts`, which reads `events.jsonl` +
per-step logs since T605) and the webui inspect route (`packages/webui/server/routes/api/runs/[id]/inspect.ts`)
— so a user can see how many envelopes each `filter://` step kept/dropped without grepping raw events.
Where the Runner writes them, keep the single-line log format (`formatLogLine`, compact-JSON meta) intact;
this task is surfacing, not re-emitting. Add the fields to whatever per-step/per-stage rollup inspect
already renders, keeping output compact.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [ ] Trace where `step-done` filter stats `{filter, kept, dropped}` originate
      (`packages/core/src/engine/runner` / `event-bus.ts`) and confirm they land in `events.jsonl` per run.
- [ ] Surface in CLI: extend `packages/cli/src/commands/inspect.ts` step stats to show
      `kept/dropped` (or `kept/total`) for filter steps, reading from `events.jsonl`.
- [ ] Surface in webui: extend the inspect route response (and its type in
      `packages/webui`) with the same fields so the Studio RunDetail can render them.
- [ ] Tests: CLI inspect test asserting a fixture run with a filter step reports kept/dropped; webui route
      test for the new fields; green via `pnpm vitest:heavy <touched test files>`.

## Done when

- `pnpm vitest:heavy <touched test files>` exits 0 with kept/dropped assertions for both surfaces.
- `mt inspect` on a fixture run containing a `filter://` step prints the kept/dropped counts (command +
  output recorded in the report).
- `pnpm exec biome ci packages/cli packages/webui packages/core && pnpm typecheck` exits 0; `docs/SKILL.md`
  updated only if `mt inspect` output contract changed visibly (bump `skill-version`, `gen:skill`).

<!-- provenance: row=7c447e228528 -->
