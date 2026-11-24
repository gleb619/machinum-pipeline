/**
 * Read-only comparison of two frozen runs (`runs/<label>/`).
 *
 *   pnpm run compare baseline tuned
 *   pnpm run compare baseline tuned --out reports/my-report.md
 *
 * Per chapter common to both runs it reports EN/RU line counts, line-parity errors, Cyrillic
 * share, RU/EN length ratio, foreign-script hits and metadata leaks, then adds the per-stage
 * wall time delta and the config diff. A Names section compares the RU text against
 * `chapters/names.json` and reports pinned-name hits versus drifting variants. Exit 1 only when
 * either run has a hard defect; name drift is a quality signal, not a failure.
 *
 * Implementation lives in `./compare-runs/`; this module keeps the script entry point and the
 * historical import surface.
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCli } from './compare-runs/cli.js'

export { compareRuns } from './compare-runs/compare.js'
export { analyzeNames } from './compare-runs/names.js'
export type {
  ChapterQuality,
  CompareOptions,
  CompareResult,
  NameEntryStats,
  NameStats,
  NameVariantRow,
  RunDefects,
} from './compare-runs/types.js'

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exit(await runCli(process.argv.slice(2)))
}
