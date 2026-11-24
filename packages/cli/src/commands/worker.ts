/**
 * `mt worker` — pull worker that registers with a main `mt serve`, mirrors its project and
 * runs routed signals.
 *
 * Implementation lives in `./worker/`; this module keeps the historical import path and
 * export surface.
 */
export { parseWorkerArgs } from './worker/args.js'
export { workerCommand } from './worker/command.js'
export { runWorker } from './worker/run.js'
export type {
  ChildHandle,
  WorkerChildSpec,
  WorkerCommandOptions,
  WorkerRunOptions,
  WorkerSignal,
  WorkerSpawnContext,
} from './worker/types.js'
