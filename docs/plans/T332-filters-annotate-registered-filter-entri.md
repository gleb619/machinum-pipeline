# T332 — Filters: annotate registered Filter entries (FT### currently on definition records)

## Keywords

Keywords: packages/core/src/filters.ts, packages/filters/src/builtin.ts, defineBuiltinFilter, filterAnnotation, annotate, pnpm annotations --kind filter, pnpm filters catalogue

## Goal

`packages/core` `filters.register()` freezes each registry entry, so `annotate(entry, filter('FT###'))`
throws. `@mt/filters` works around it by attaching FT### to a wrapper definition object
(`defineBuiltinFilter` in `packages/filters/src/builtin.ts` builds an `annotation` via `filterAnnotation`
and annotates the wrapper, not the registered `Filter`). Deliver: FT### annotations live on a canonical,
discoverable surface — every registered filter and alias carries its FT### through the same annotation
mechanism tools/waypoints use, so `pnpm annotations --kind filter` (after `pnpm build`) lists every FT###
exactly once and `pnpm filters` renders the catalogue from annotations rather than the ad-hoc `id` field.
Investigate first whether the wrapper-annotation path already satisfies the catalogue; the fix may be
small (surface the wrapper's annotation to the annotation collector / catalogue reader) — keep it that
small. Do not unfreeze registry entries.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 45m
Estimated: 11m15s

## Steps

- [x] Audit the current path: run `pnpm build && pnpm annotations --kind filter` and `pnpm filters`;
      record what lists FT### today and what reads the wrapper `annotation` vs the `id` field.
- [x] Close the gap: make the annotation collector (scripts behind `pnpm annotations`) and/or the
      `pnpm filters` catalogue read the `filterAnnotation` attached by `defineBuiltinFilter` /
      `defineBuiltinFilterAlias`, so FT### needs no separate `id` lookup.
- [x] Deduplicate: one FT### per filter/alias across catalogue and annotations output; a missing or
      duplicate FT### is a loud error, not silence.
- [x] Tests: extend the annotations/filters catalogue tests to assert every FT### from
      `packages/filters/src` appears exactly once in `pnpm annotations --kind filter --json`; green via
      `pnpm vitest:heavy <touched test files>`.

## Done when

- `pnpm build && pnpm annotations --kind filter --json` lists every FT### in `packages/filters/src`
  exactly once (verified count vs `grep -r "FT0" packages/filters/src`).
- `pnpm filters` catalogue still renders correct rows after the change.
- `pnpm vitest:heavy <touched test files>` exits 0 and `pnpm exec biome ci packages/core packages/filters
  packages/cli && pnpm typecheck` exits 0.

<!-- provenance: row=05e2a3b3f37b -->
