# T422 — Clean up legacy URI wording in docs and plans

## Keywords

uri registry, scheme validation, docs, plans, UC051, kanban

## Goal

URI validation uses the generic invalid-scheme error; stale wrapper terminology removed from guiding docs, plans and the board.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 17m57s

## Steps

- [x] Code: `packages/core/src/uri/registry.ts` rejects an illegal scheme with the generic message; `SCHEME_NAME_PATTERN` allows only letters, digits, dot and hyphen
- [x] Tests: `packages/core/tests/uri.test.ts` covers an illegal scheme character generically; no syntax-specific rejection tests remain
- [x] Plans: stale wrapper wording removed from `docs/plans/slot-scheme.md`; this plan renamed
- [x] Kanban: T422 row retitled, linked to this plan, status Done
- [x] Docs: UC051 in `docs/guiding/uc.md` describes a `via` wrapper, not URI joining
- [x] Gate: repository-wide wording grep clean; `pnpm typecheck`, `pnpm lint`, core + waypoint tests green

## Done when

- the wording grep prints only TypeScript project-reference and GitHub-action matches
- `pnpm typecheck`, `pnpm lint`, `pnpm --filter=@mt/core test` and `pnpm --filter=@mt/waypoint test` pass
- `at kanban lint` reports no violation
<!-- provenance: row=0940e92ba5bf -->
