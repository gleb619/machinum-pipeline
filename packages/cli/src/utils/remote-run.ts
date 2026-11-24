/**
 * Remote run client: push the project, start a run on `mt serve`, stream its events and pull
 * artifacts back. Implementation lives in `./remote-run/`; this module keeps the historical
 * import path and export surface.
 */
export { assertCapabilities, assertShippableInputs } from './remote-run/inputs.js'
export { resumeRemotePipeline, runOnWorker, runRemotePipeline } from './remote-run/index.js'
export type {
  RemoteResumeOptions,
  RemoteRunFlags,
  RemoteRunLogger,
  RemoteRunOptions,
  RemoteRunOutcome,
  RemoteWorkerRunOptions,
} from './remote-run/types.js'
