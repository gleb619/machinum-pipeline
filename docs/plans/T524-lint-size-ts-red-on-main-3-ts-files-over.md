# T524 — lint:size:ts red on main: 3 ts files over the 600-line error limit

## Keywords

Keywords: packages/components/src/App.chrome.test.ts, packages/core/src/dsl/builder.ts, packages/tools/src/modification/proofread.ts, scripts/lint-file-size.ts, lint:size:ts

## Goal

`pnpm lint:size:ts` fails with 3 errors on main — files above the 600-line hard limit:

- `packages/components/src/App.chrome.test.ts` (666)
- `packages/core/src/dsl/builder.ts` (601)
- `packages/tools/src/modification/proofread.ts` (602)

Split each file so every file lands under the limit. No behaviour change, no public API change.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 1h
Estimated: 27m27s

## Steps

- [ ] Split `packages/core/src/dsl/builder.ts` (601 lines): move one cohesive block of stage/step builders into a sibling module under `packages/core/src/dsl/`; `builder.ts` keeps every exported symbol and its signature.
- [ ] Split `packages/tools/src/modification/proofread.ts` (602 lines): extract one cohesive block into a sibling module under `packages/tools/src/modification/`; the tool's inputs, outputs and error behaviour stay identical.
- [ ] Split `packages/components/src/App.chrome.test.ts` (666 lines) into two test files (host-contract cases and view/render cases); every existing case and assertion is kept, no case is dropped or weakened.
- [ ] Verify the three packages: `pnpm --filter=@mt/core exec vitest run`, `pnpm --filter=@mt/tools exec vitest run`, `pnpm --filter=@mt/components exec vitest run`.

## Done when

- `pnpm lint:size:ts` exits 0 with 0 errors, and each of the three files is under 600 lines
- the core, tools and components vitest suites are green with the same test count as before the split
- `pnpm typecheck` is green
- `git diff --stat` shows only splits/moves inside the three packages — no exported symbol removed or renamed
<!-- provenance: row=917cb056aee9 -->
