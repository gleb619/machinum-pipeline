# T498 — compose gate: test-cmd lacks typecheck+install, drift slips to main

Status: **Planned**. Docs-only slice: the loop's own gate definitions in `docs/kanban-loop.md`.

## Keywords

Keywords: docs/kanban-loop.md, TEST, LINT, test-cmd, lint-cmd, pnpm test:heavy, pnpm typecheck, root vitest.config.ts, scripts/heavy-run.sh

## Goal

The compose CHECK gate must cover the repo's typecheck and its package test suites. Today it does not.

Verified facts:

- `vitest.config.ts` at the repo root has `include: ['scripts/**/*.test.ts']`. A root `npx vitest run` therefore runs 22 script files (141 tests) and **no package test** — the cli, core, webui, mcp and waypoint suites never run in the compose gate.
- The `TEST` row of the Commands table in `docs/kanban-loop.md` is `CI=true pnpm install --frozen-lockfile && pnpm turbo build --filter=@mt/cli && npx vitest run`, and the RUN section passes it as `--test-cmd`. So the compose gate is green while a package suite is red.
- `at compose --lint-cmd` defaults to `pnpm exec biome ci . && npx tsc --noEmit`. The repo typecheck is `pnpm typecheck` (turbo, per package) plus `pnpm typecheck:samples` (both sample projects). `npx tsc --noEmit` is neither.
- The merge gate `scripts/merge-worktree.sh` does run `pnpm exec biome ci .`, `pnpm build:heavy`, `pnpm typecheck` and `pnpm test:heavy`. The gap is the pre-merge CHECK gate, which reports success on a tree that the merge gate then rejects — the agent learns about breakage from the merge, not from its own gate.

The fix is documentation: correct the gate definitions in `docs/kanban-loop.md` and make the compose invocation pass them explicitly.

## Steps

- [ ] Replace the `TEST` row of the Commands table in `docs/kanban-loop.md` with `CI=true pnpm install --frozen-lockfile && pnpm turbo build --filter=@mt/cli && pnpm test:heavy`.
- [ ] Rewrite the paragraph under the table that justifies `npx vitest run`. State the reason it was dropped: the root `vitest.config.ts` includes only `scripts/**/*.test.ts`, so the root suite never touches a package suite. Keep the install and the `@mt/cli` build steps and their reasons — both still hold.
- [ ] State that `pnpm test:heavy` is the `scripts/heavy-run.sh` wrapper, so the compose gate and the merge gate share the same 2-slot lock and never run two full suites at once.
- [ ] Add `--lint-cmd 'pnpm exec biome ci . && pnpm typecheck'` to the `at compose` invocation in the RUN section, so the gate does not rely on the tool default `npx tsc --noEmit`, which is not the repo typecheck. Keep `--test-cmd '<TEST>'`.
- [ ] Run `pnpm exec biome ci .` and `pnpm lint:md` on the changed document, and confirm `at kanban lint` stays green.

## Rejected alternatives

| Alternative | Why not |
|---|---|
| Add a root vitest workspace that picks up the package suites | The repo's per-package vitest configs own their own setup; a root workspace would change how `pnpm test` behaves for every developer. |
| Change the `at` tool's default `--test-cmd` | `at` is a separate tool, not this repository. |
| Drop the install step from `TEST` | A task may add a dependency; without the install the next typecheck fails on missing types. |
| Leave the gate and rely on the merge gate | The merge gate still blocks the merge, but the agent only learns about the breakage after it has spent its whole round. |

## Done when

- `grep -n "pnpm test:heavy" docs/kanban-loop.md` prints the new `TEST` row and the RUN section.
- `grep -n -- "--lint-cmd" docs/kanban-loop.md` prints a line in the RUN section.
- `pnpm exec biome ci .` exits 0.
- `pnpm lint:md` exits 0.
- `at kanban lint` exits 0.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 25m
Estimated: 7m28s
<!-- provenance: row=a6c51075c219 -->
