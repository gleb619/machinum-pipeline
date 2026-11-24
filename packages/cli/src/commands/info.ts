/**
 * `mt info` — show the effective project config (secrets masked) and the `.mt` state/runs.
 *
 * Usage: mt info [--json] [--runs <n>]
 *
 * Implementation lives in `./info/`; this module keeps the historical import path and
 * export surface.
 */
export { parseInfoArgs } from './info/args.js'
export { infoCommand } from './info/command.js'
export type {
  CheckpointCounts,
  InfoDocument,
  InfoOptions,
  RunInfo,
  RunSummary,
  SizeEntry,
  SlowStep,
  StepCounts,
} from './info/types.js'
