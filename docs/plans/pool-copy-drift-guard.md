# T185 — Arch test: router/tools OpenRouterPool copies must stay identical

## Keywords

Keywords: packages/router/server/utils/openrouter-pool.ts, packages/tools/src/core/openrouter-pool.ts, arch test, drift

## Goal

`docs/steering/structure.md:166` states the OpenRouter key pool is "a deliberate copy of `packages/tools/src/core/openrouter-pool.ts`, kept in sync by hand", because `@mt/router` must have zero `@mt/*` imports (`packages/router/tests/layers.arch.test.ts`). The header comment of `packages/router/server/utils/openrouter-pool.ts:4-10` repeats it and only points at `packages/tools/tests/llm-client.test.ts` for semantics. Today (diff checked) the `OpenRouterPool` / `OpenRouterPoolSupplier` class bodies are byte-identical, but nothing fails when one side changes: e.g. a fix to the 429/402 handling lands in tools (`T160`-style work touches this pool) and the router keeps the old rotation, so the gateway blocks/disables keys differently from the SDK client. End state: an arch test normalizes both files (strip comments/blank lines/trailing whitespace; cut the tools-only tail starting at the `import { createHash }` / `applyPoolError` section) and asserts the shared class text is equal, with a failure message telling which file to copy from/to.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Write the test in `packages/router/tests/pool-copy.arch.test.ts` reading both files via relative path (`../../tools/src/core/openrouter-pool.ts`) with `node:fs` — a file read, not an import, so the layers arch test still passes (check `layers.arch.test.ts` does not forbid the path string; if it does, allowlist this test file there)
- [ ] Verify the test fails: temporarily change one char in the router copy, run, revert
- [ ] Mention the guard in the header comment of both pool files and in `docs/steering/router.md`
- [ ] `pnpm lint && pnpm typecheck`

## Done when

- `pnpm --filter=@mt/router exec vitest run tests/pool-copy.arch.test.ts` exits 0
- Editing either class body alone makes it exit 1 (verified once manually)
- `pnpm lint && pnpm typecheck` exit 0
<!-- provenance: row=77d6f63b8c59 layout=347ba342e2da -->
