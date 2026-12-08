# T367 — test gate: webui tools-registry test needs timeout headroom

## Keywords

Keywords: tools-registry.test.ts, vitest testTimeout, buildToolRegistry, discoverPipelines,
sample2-practical, packages/webui/vitest.config.ts, merge gate

## Goal

Every task worktree fails the merge gate on `@mt/webui#test`:

```
FAIL  tests/api/tools-registry.test.ts > GET /api/tools nested pipelines and process exports
  > finds the sample2 tools nested in batch children and process exports
  Error: Test timed out in 5000ms.
```

The test imports the real `samples/sample2-practical` pipeline modules, so on a cold transform
cache it needs about 5 s while the default per-test timeout is 5000 ms. The gate runs in a fresh
worktree with a cold cache, so the failure repeats for every task (T589 and T590 both hit it on
2026-12-08). On a warm cache the same test takes 2.8 s.

Give that test headroom so the gate is green again, and keep the fix narrow: the timeout is the
symptom, `buildToolRegistry` scanning the whole sample project per request is the cost.

## Time

<!-- Planned: the planning agent's commitment (>= 2m per step). Estimated: written by `at kanban estimate` — do not edit. -->
Planned: 30m
Estimated: 7m30s

## Steps

- [ ] Measure the failing test from a cold cache (fresh worktree) and record the real duration.
- [ ] Give the sample2 scan test an explicit timeout with headroom (at least 20 s), or raise the
      `@mt/webui` package timeout in `packages/webui/vitest.config.ts`.
- [ ] Audit the other `@mt/webui` tests that import real sample projects for the same 5 s cliff.
- [ ] Keep the change test-side only: no production timeout or sleep.

## Done when

- `pnpm --filter=@mt/webui exec vitest run tests/api/tools-registry.test.ts` exits 0 in a fresh
  worktree with a cold transform cache.
- `pnpm --filter=@mt/webui run test` exits 0.
- `pnpm exec biome ci .` exits 0.
