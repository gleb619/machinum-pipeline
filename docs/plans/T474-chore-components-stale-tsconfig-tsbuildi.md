# T474 — chore(components): stale tsconfig.tsbuildinfo breaks concurrent typecheck

## Keywords

Keywords: tsconfig.tsbuildinfo, TS6053, vue-tsc, typecheck, concurrent agents, packages/components

## Goal

Concurrent agents see `TS6053: <file> not found` for a test file another agent just deleted, because
`packages/components/tsconfig.tsbuildinfo` still lists it. Make the typecheck ignore or refresh the
stale build info (e.g. `incremental: false` for `vue-tsc --noEmit`, or a clean step), and document it.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 20m
Estimated: -

## Steps

- [ ] Reproduce with a scratch test file removed after a successful `vue-tsc` run.
- [ ] Apply the chosen fix and keep incremental typechecking if possible.
- [ ] Verify two concurrent typecheck runs stay clean while test files are being moved.

## Done when

`pnpm --filter=@mt/components run typecheck` stays green after deleting a test file that the
previous run compiled; no manual `rm tsconfig.tsbuildinfo` needed.
<!-- provenance: row=f3204587a565 -->
