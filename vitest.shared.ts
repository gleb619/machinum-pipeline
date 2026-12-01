/**
 * Shared vitest resource caps, spread into every `vitest*.config.ts` (`...resourceCaps`).
 *
 * Several agents/loops run test suites on one box at once; an uncapped vitest fans out one fork
 * per core and each test that spawns `mt run` adds a node+tsx cold start on top. Cap the fork
 * pool (default 2, override with `VITEST_MAX_WORKERS=N`) so concurrent runs queue instead of
 * thrashing. Test semantics are unchanged: `forks` is the vitest 2 default, files stay isolated.
 * Pair with `scripts/heavy-run.sh` (`pnpm test:heavy`) for the cross-process 2-slot lock.
 */
const parsed = Number.parseInt(process.env.VITEST_MAX_WORKERS ?? '', 10)
export const maxWorkers = Number.isFinite(parsed) && parsed > 0 ? parsed : 2

export const resourceCaps = {
  pool: 'forks' as const,
  poolOptions: { forks: { minForks: 1, maxForks: maxWorkers } },
}
