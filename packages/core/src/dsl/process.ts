import { loadGlobalContext } from '../config.js'
import { Runner } from '../engine/runner.js'
import type { ProcessMode } from '../process.js'
import type {
  GlobalContext,
  Pipeline,
  Process,
  ProcessConfig,
  ProcessOptions,
  ProcessRunOptions,
} from '../types.js'
import { isPipeline } from './pipeline-utils.js'

/**
 * A process-level installer: either a side-effect function or an object with
 * `install()`. Runs at pipeline-module load time (before the Runner starts), so
 * whatever it registers process-wide is active for every run in the process.
 * The LLM-mock installer (`mockLlm(...)` from `@mt/tools`) is the primary example.
 */
export type ProcessInstall = (() => void) | { install(): void }

/**
 * Entry point for process-level setup that wraps a pipeline definition:
 * `.install(...)` applies process-wide installers (mock LLM providers, …) at
 * module load, `.config({ env })` declares pipeline-scoped env defaults,
 * `.pipeline(p)` returns the pipeline (with the config attached) so the chain
 * can be the module's default export.
 *
 * Process form: `defineProcess(pipelines, { id? })` groups several pipelines
 * into one runnable entity. It runs them sync (sequential, declaration order)
 * by default; `.parallel(true)` returns a parallel-mode copy and
 * `await proc.run(ctx?, options?)` executes them (one Runner/run id each,
 * shared GlobalContext). See {@link Process}.
 *
 * ```ts
 * export default defineProcess()
 *   .install(mockLlm({ source: ['answer'] }))
 *   .config({ env: { MT_CHUNK_SIZE: '40' } })
 *   .pipeline(definePipeline().from('jsonl://./in.jsonl').use(myTool).to('md://./out'))
 * ```
 *
 * @example
 * // Process: run every pipeline, in parallel
 * export default defineProcess([pipelineA, pipelineB], { id: 'all' }).parallel(true)
 * ```
 */
export function defineProcess(): ProcessBuilder
export function defineProcess(
  pipelines: readonly Pipeline[],
  options?: ProcessOptions,
): ProcessBuilder
export function defineProcess(
  pipelines?: readonly Pipeline[],
  options?: ProcessOptions,
): ProcessBuilder {
  return new ProcessBuilder(pipelines, options)
}

/**
 * Process builder: process-level setup (`.install()`, `.config()`, terminal
 * `.pipeline()`) plus, when created with a pipelines array, runnable process
 * behavior (`.parallel(flag)`, `.run()`) — see {@link Process}.
 */
export class ProcessBuilder implements Process {
  private readonly _config: ProcessConfig = {}
  private readonly _pipelines?: Pipeline[]
  private readonly _mode: ProcessMode = 'sync'
  private readonly _processId: string = 'process'

  constructor(pipelines?: readonly Pipeline[], options?: ProcessOptions) {
    if (pipelines !== undefined) {
      if (!Array.isArray(pipelines) || pipelines.length === 0) {
        throw new TypeError('defineProcess: pipelines must be a non-empty array')
      }
      for (const [index, pipeline] of pipelines.entries()) {
        if (!isPipeline(pipeline)) {
          throw new TypeError(
            `defineProcess: pipelines[${index}] must be an object with a string id and a steps array`,
          )
        }
      }
      this._pipelines = [...pipelines]
      this._processId = options?.id ?? 'process'
      this._mode = options?.mode ?? 'sync'
      this.applyEnvDefaults()
    }
  }

  /** `'process'` for the runnable form (`defineProcess([...])`); `undefined` for setup-only builders. */
  get kind(): 'process' | undefined {
    return this._pipelines ? 'process' : undefined
  }
  /** Process id (runnable form only). */
  get id(): string {
    return this._processId
  }
  /** Defensive copy of the process pipelines (empty for setup-only builders). */
  get pipelines(): readonly Pipeline[] {
    return this._pipelines ?? []
  }
  /** Run mode; `'sync'` unless `.parallel(true)` was used. */
  get mode(): ProcessMode {
    return this._mode
  }

  /** Apply installers immediately (pipeline-module load time). Chainable. */
  install(...installs: ProcessInstall[]): ProcessBuilder {
    for (const install of installs) {
      if (typeof install === 'function') install()
      else install.install()
    }
    return this
  }

  /**
   * Declare pipeline-scoped env defaults. Repeated calls merge; later values win.
   * Defaults never override `process.env` or the mt.json env at run time.
   */
  config(config: ProcessConfig): ProcessBuilder {
    if (config.env) {
      this._config.env = { ...this._config.env, ...config.env }
      this.applyEnvDefaults()
    }
    return this
  }

  /** Terminal step: returns the pipeline as-is (with env defaults attached) for the default export. */
  pipeline<P extends Pipeline<unknown, unknown>>(pipeline: P): P {
    this.applyEnvDefaults(pipeline)
    return pipeline
  }

  /**
   * Return a new builder with the same id/pipelines/env; `flag` (default
   * `true`) selects parallel mode, `false` sync. The original is unchanged.
   */
  parallel(flag = true): ProcessBuilder {
    const next = new ProcessBuilder(this._pipelines, {
      id: this._processId,
      mode: flag ? 'parallel' : 'sync',
    })
    if (this._config.env) next._config.env = { ...this._config.env }
    return next
  }

  /**
   * Run every pipeline of this process: one Runner/run id each, sharing one
   * GlobalContext. Sync mode (default) runs sequentially in declaration order
   * and stops on the first failure; parallel mode starts every Runner and
   * awaits `Promise.all` (a failure rejects the run). Without a context
   * argument the global context is loaded from `process.cwd()`.
   */
  async run(globalContext?: GlobalContext, options?: ProcessRunOptions): Promise<void> {
    const pipelines = this._pipelines
    if (!pipelines) {
      throw new Error(
        'defineProcess().run(): no pipelines to run — use the process form defineProcess([...])',
      )
    }
    const ctx = globalContext ?? (await loadGlobalContext(process.cwd()))

    const { runIdFor, ...runnerOptions } = options ?? {}

    const runOne = async (pipeline: Pipeline): Promise<void> => {
      const runId = runIdFor?.(pipeline)
      // Without a per-child id the caller's options object is handed over unchanged, so a
      // `defineProcess().run({...})` caller keeps object identity (and its own defaults).
      const childOptions = runId === undefined ? options : { ...runnerOptions, runId }
      const runner = new Runner(pipeline, ctx, childOptions)
      const started = runner.start()
      options?.onRunner?.(runner, pipeline)
      await started
    }

    if (this._mode === 'parallel') {
      await Promise.all(pipelines.map(runOne))
      return
    }

    for (const pipeline of pipelines) {
      await runOne(pipeline)
    }
  }

  /** Attach the declared env defaults to one pipeline (or every process pipeline). */
  private applyEnvDefaults(only?: Pipeline): void {
    const env = this._config.env
    if (!env) return
    if (only) {
      only.envDefaults = { ...only.envDefaults, ...env }
      return
    }
    for (const pipeline of this._pipelines ?? []) {
      pipeline.envDefaults = { ...pipeline.envDefaults, ...env }
    }
  }
}
