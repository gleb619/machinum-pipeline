import { itemOf } from '../../exchange.js'
import type {
  CheckpointNode,
  Envelope,
  FilterStepStats,
  Pipeline,
  PipelineInterceptor,
  PipelineStep,
  RunContext,
  Source,
  Splitter,
} from '../../types.js'
import { registry } from '../../uri.js'
import { markDone, markFailed } from '../checkpoint.js'
import { seedFirstEnvelope } from './seed.js'
import {
  emptyEnvelope,
  fanOut,
  groupStream,
  normalizeStream,
  resolveBatchSize,
  tagSourceSpans,
} from './streams-helpers.js'
import { RunnerTrace } from './trace.js'
import type { EnvelopeStream, SourceCursor } from './types.js'

/**
 * Stream construction: turns a pipeline's step list into an envelope stream and tracks step
 * completion. Nested/step-specific streams are implemented by the derived classes.
 */
export abstract class RunnerStreams extends RunnerTrace {
  /**
   * Build the envelope stream for a pipeline's steps.
   *
   * Recursive: `fork` and `subflow` call this again with the child pipeline, so nested
   * pipelines support every DSL op (source/target/batch/flatMap/tap/fork/subflow)
   * instead of a tool-only subset. The incoming `input` stream is the head of the chain;
   * `null` means the pipeline must supply its own data via a `source` step.
   */
  protected async buildStream(
    pipeline: Pipeline,
    input: EnvelopeStream | null,
    runContext: RunContext,
    inheritedInterceptors: readonly PipelineInterceptor[] = [],
  ): Promise<EnvelopeStream | null> {
    let stream = input
    let hasSourceStep = false
    /** The seed belongs to the first root-source stream only, not to a later source step. */
    let rootSourceClaimed = false
    // Interceptors wrapping every tool invoke of this pipeline level: the pipeline's own
    // registrations win; without any (`undefined`), the parent's are inherited — so
    // fork/subflow children (and nested pipelines) wrap tool steps with the parent chain.
    const interceptors = pipeline.interceptors ?? inheritedInterceptors
    // Source position of this pipeline level, kept on its own checkpoint node: the root for
    // the top-level pipeline, the nested node for a fork/subflow child.
    const cursorNode = this.cursorNode(runContext)
    // Shared by the level's `source` and `target` steps: the cursor counts source items, so a
    // fan-out step cannot inflate it (see `SourceCursor`).
    const cursor: SourceCursor = { node: cursorNode, start: 0, pulled: 0, active: false }

    for (const [index, step] of pipeline.steps.entries()) {
      // Pause if signaled. A replay-to-step pause is terminal for this execution: stop
      // configuring steps instead of waiting for an unpause that will not come.
      while (this.stateMachine.current === 'paused' && !this.debugStopReached) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }

      if (this.debugStopReached || this.stateMachine.current !== 'running') break

      const stepId = this.nextStepId(step)
      const stepIndex = index + 1
      // Clone the chain plus one wrapper for the selected step — never mutate the
      // exported pipeline. Only tool steps can be replayed (an around interceptor wraps
      // a tool invoke); nested pipelines keep the plain inherited chain.
      const debugThisStep =
        this.options.debug?.stopAfterStep === stepIndex &&
        step.type === 'tool' &&
        runContext.checkpoint.depth === 0
      const traceThisStep = this.traceEnabled && step.type === 'tool'
      const stepInterceptors =
        debugThisStep || traceThisStep
          ? [
              ...interceptors,
              ...(traceThisStep ? [this.traceInterceptor(step, stepId, stepIndex)] : []),
              ...(debugThisStep ? [this.debugInterceptor(stepIndex)] : []),
            ]
          : interceptors
      // Steps without a tool interceptor replay through the generic first-envelope seam.
      const stopAfterThisStep =
        this.options.debug?.stopAfterStep === stepIndex &&
        step.type !== 'tool' &&
        runContext.checkpoint.depth === 0 &&
        !this.debugStopReached

      this.logger(stepId).debug(`Configuring pipeline stream for step: ${step.type} (${stepId})`)

      const upstream = stream

      // Set by a `filter` step so its drained stream can report counters on `step-done`.
      let stepStats: FilterStepStats | undefined

      switch (step.type) {
        case 'source': {
          hasSourceStep = true
          const rawUri = step.config.uri as string
          const uri = registry.expandAliases(rawUri, this.globalContext.settings)
          if (uri !== rawUri) this.logger(stepId).debug(`Resolved URI alias '${rawUri}' → '${uri}'`)
          const source =
            (step.config.instance as Source<unknown> | undefined) ?? registry.resolveSource(uri)
          const resumeCursor = typeof cursorNode.cursor === 'number' ? cursorNode.cursor : undefined
          // The source logs through `ctx.run.logger` — bind it to this step so those
          // lines land in the step's log file next to the engine's own lines.
          const stepRun = this.stepRunContext(runContext, stepId)
          const claimSeed = !rootSourceClaimed
          rootSourceClaimed = true
          cursor.active = true
          cursor.pulled = 0
          // A new attempt re-derives every output position, so the previous span map is stale.
          cursorNode.cursorSpans = []
          if (resumeCursor !== undefined && source.resume) {
            this.logger(stepId).debug(`Resuming source '${uri}' from cursor ${resumeCursor}`)
            cursor.start = resumeCursor
            stream = normalizeStream(
              source.resume({ run: stepRun, events: this.eventsFacade }, resumeCursor),
            )
          } else {
            if (resumeCursor !== undefined) {
              this.logger(stepId).debug(
                `Source '${uri}' has no resume() — replaying it from the start`,
              )
            }
            // A replay from item 0 re-derives every position, so the old position is dropped.
            cursor.start = 0
            cursorNode.cursor = undefined
            cursorNode.cursorWrites = undefined
            const started = normalizeStream(
              source.start({ run: stepRun, events: this.eventsFacade }),
            )
            // Graph "Run" sheet data: seed only the first envelope of the root source, never
            // a resumed stream (its first envelope already passed the seed point).
            stream =
              claimSeed && this.options.seed && runContext.checkpoint.depth === 0
                ? seedFirstEnvelope(started, this.options.seed)
                : started
          }
          stream = tagSourceSpans(stream, cursor)
          break
        }
        case 'tool': {
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Tool step requires a preceding stream or source step')
          }
          stream = this.runTool(step, stream, stepId, pipeline, runContext, stepInterceptors)
          break
        }
        case 'target': {
          // A target consumes its stream eagerly, so there is no yielded envelope to hook.
          // Track the last envelope written and pause/trace after the write instead.
          let lastWritten: Envelope<unknown> | undefined
          let targetStartMonoMs: number | undefined
          let targetNode: CheckpointNode | undefined
          const runner = this
          // Lazy: the target's step node appears when its first envelope is written, which keeps
          // the checkpoint children in execution order (a target that writes nothing still ends up
          // recorded once the stream drains below).
          const stepNode = (): CheckpointNode | undefined => {
            targetNode ??= this.checkpointForStep(stepId, step.type, cursorNode)
            return targetNode
          }
          let targetStream = stream
          if (targetStream) {
            const pending = targetStream
            targetStream = (async function* () {
              for await (const env of pending) {
                lastWritten = env
                targetStartMonoMs ??= performance.now()
                stepNode()
                // Started at the first written envelope, not at stream construction.
                runner.traceBegin(step, stepId, stepIndex)
                yield env
              }
            })()
          }
          try {
            await this.writeTarget(step, stepId, targetStream, runContext, cursor)
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            const node = stepNode()
            if (node) markFailed(node, message)
            this.traceBegin(step, stepId, stepIndex)
            await this.traceEnd(stepId, 'failed', message)
            throw error
          }
          // A replay stop upstream ended the stream before this target accepted a single
          // envelope: the step never ran, so it must not reach the checkpoint or the trace.
          if (this.debugStopReached && !lastWritten) break
          if (stopAfterThisStep && lastWritten) {
            // Replay-to-step on a target: the stop finalizes the step (checkpoint done, trace
            // line, `step-done`) and pauses, so the normal done path below is skipped.
            const snapshotEnv = lastWritten
            await this.stopForDebug(
              stepIndex,
              this.debugStepInfo(step, stepId, stepIndex),
              snapshotEnv,
              snapshotEnv,
              Math.max(0, Math.round(performance.now() - (targetStartMonoMs ?? 0))),
            )
            break
          }
          const doneNode = stepNode()
          if (doneNode) markDone(doneNode)
          if (lastWritten) this.traceObserve(step, stepId, stepIndex, lastWritten)
          this.traceBegin(step, stepId, stepIndex)
          await this.traceEnd(stepId, 'done')
          await this.emitEvent('step-done', stepId)
          this.scheduleBoundaryPersist()
          break
        }
        case 'batch': {
          const size = resolveBatchSize(step.config.size, runContext.global.env)
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Batch step requires a preceding stream or source step')
          }
          const nested = step.config.pipeline as Pipeline | undefined
          const grouped = groupStream(stream, size, step.config.slide === true)
          stream = nested
            ? this.batchScopeStream(nested, grouped, stepId, size, runContext, interceptors)
            : grouped
          break
        }
        case 'flatmap': {
          const fn = step.config.fn as (item: unknown) => unknown[] | Promise<unknown[]>
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('FlatMap step requires a preceding stream or source step')
          }
          const sourceStream = stream
          stream = (async function* () {
            for await (const env of sourceStream) {
              const items = await fn(itemOf(env))
              yield* fanOut(env, items)
            }
          })()
          break
        }
        case 'split': {
          const splitter = step.config.splitter as Splitter<unknown>
          const subPipeline = step.config.pipeline as Pipeline | undefined
          if (!subPipeline) {
            throw new Error(
              `Step ${stepId}: split step requires a nested pipeline — use .subflow('<source>', pipeline)`,
            )
          }
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Split step requires a preceding stream or source step')
          }
          stream = this.splitSubflowStream(
            splitter,
            subPipeline,
            stream,
            stepId,
            runContext,
            interceptors,
          )
          break
        }
        case 'tap': {
          const fn = step.config.fn as (env: Envelope<unknown>) => void | Promise<void>
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Tap step requires a preceding stream or source step')
          }
          const sourceStream = stream
          stream = (async function* () {
            for await (const env of sourceStream) {
              await fn(env)
              yield env
            }
          })()
          break
        }
        case 'filter': {
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Filter step requires a preceding stream or source step')
          }
          stepStats = { filter: String(step.config.uri ?? ''), kept: 0, dropped: 0 }
          stream = this.filterStream(step, stream, stepId, pipeline, runContext, stepStats)
          break
        }
        case 'fork': {
          if (!stream && !hasSourceStep) {
            stream = emptyEnvelope()
          }
          if (!stream) {
            throw new Error('Fork step requires a preceding stream or source step')
          }
          stream =
            step.config.parallel === true && Array.isArray(step.config.pipelines)
              ? this.parallelForkStream(
                  step.config.pipelines as Pipeline[],
                  stream,
                  stepId,
                  runContext,
                  interceptors,
                )
              : this.forkStream(step, stream, stepId, runContext, interceptors)
          break
        }
        case 'subflow': {
          stream = await this.subflowStream(step, stream, stepId, runContext, interceptors)
          break
        }
        default:
          this.logger(stepId).warn(`Unsupported pipeline step type in stream: ${step.type}`)
      }

      // A stream-shaped step ends where its consumer stops pulling, so the boundary is
      // only observable on the stream itself — record it as the envelopes run out.
      if (stream && stream !== upstream) {
        if (stepInterceptors !== interceptors) stream = this.haltAfterDebug(stream)
        stream = this.trackStep(
          stepId,
          step,
          stepIndex,
          stream,
          cursorNode,
          stepStats,
          stopAfterThisStep,
        )
      }
    }

    return stream
  }

  /**
   * Pass a step's stream through unchanged, recording a `step-done` event once it runs dry.
   * The event is skipped when the consumer abandons the stream early (a throw upstream):
   * a generator suspended at `yield` is closed without running the statements below the
   * loop, so a step never reports completion — or a trace line — that it did not reach.
   *
   * The step's checkpoint node goes `in-progress → done` on drain and `→ failed` with the
   * error message when the step's own stream throws. The `before`/`after` pair of the trace
   * is the first envelope the step yielded (tool steps are sampled by their interceptor).
   */
  protected trackStep(
    stepId: string,
    step: PipelineStep,
    index: number,
    stream: EnvelopeStream,
    parent: CheckpointNode,
    stats?: FilterStepStats,
    stopAfter = false,
  ): EnvelopeStream {
    const runner = this
    return (async function* () {
      // A replay stop upstream ended the chain before this step was ever pulled: the step did
      // not run, so it gets no checkpoint node, no trace line and no `step-done` event.
      if (runner.debugStopReached) return
      // Lazy: a step node appears only once the step actually produces/pulls its first item.
      // Nesting steps (`fork`/`batch`/`subflow`/`split`) own nested nodes, so they return none.
      let node: CheckpointNode | undefined | null
      let sawEnvelope = false
      const startedMonoMs = performance.now()
      const stepNode = (): CheckpointNode | undefined => {
        if (node === undefined) node = runner.checkpointForStep(stepId, step.type, parent)
        return node ?? undefined
      }
      try {
        for await (const env of stream) {
          sawEnvelope = true
          stepNode()
          runner.traceObserve(step, stepId, index, env)
          if (stopAfter) {
            // Replay-to-step: finalize this step like a normal drain (checkpoint done, trace
            // line with its before/after pair, `step-done`) and pause before the envelope
            // leaves — the next step never starts.
            await runner.stopForDebug(
              index,
              runner.debugStepInfo(step, stepId, index),
              env,
              env,
              Math.max(0, Math.round(performance.now() - startedMonoMs)),
              stats,
            )
            return
          }
          yield env
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const failedNode = stepNode()
        if (failedNode) markFailed(failedNode, message)
        runner.traceBegin(step, stepId, index)
        await runner.traceEnd(stepId, 'failed', message)
        throw error
      }
      // The replay stop already finalized this step (a concurrent tool map can have yielded an
      // envelope before the stop landed): never emit its `step-done` twice.
      if (runner.isDebugStopFinalized(stepId)) return
      // A replay stop ends the execution chain; downstream steps then drain an empty stream
      // without ever running. Do not record them as done.
      if (runner.debugStopReached && !sawEnvelope) return
      const doneNode = stepNode()
      if (doneNode) markDone(doneNode)
      runner.traceBegin(step, stepId, index)
      await runner.traceEnd(stepId, 'done')
      await runner.emitEvent('step-done', stepId, undefined, stats)
      // No persist here: intermediate streams drain inside the target's write loop,
      // before the target closes — a persist at this point would clamp the cursor
      // to not-yet-committed output. The target step's step-done persist covers it.
    })()
  }

  protected abstract batchScopeStream(
    nested: Pipeline,
    grouped: EnvelopeStream,
    stepId: string,
    size: number,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream

  protected abstract forkStream(
    step: PipelineStep,
    sourceStream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream

  protected abstract splitSubflowStream(
    splitter: Splitter<unknown>,
    subPipeline: Pipeline,
    sourceStream: EnvelopeStream,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream

  protected abstract parallelForkStream(
    branches: readonly Pipeline[],
    sourceStream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream

  protected abstract subflowStream(
    step: PipelineStep,
    upstream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): Promise<EnvelopeStream | null>

  protected abstract runTool(
    step: PipelineStep,
    sourceStream: EnvelopeStream,
    stepId: string,
    pipeline: Pipeline,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream

  protected abstract writeTarget(
    step: PipelineStep,
    stepId: string,
    stream: EnvelopeStream | null,
    runContext: RunContext,
    cursor: SourceCursor,
  ): Promise<void>

  protected abstract filterStream(
    step: PipelineStep,
    sourceStream: EnvelopeStream,
    stepId: string,
    pipeline: Pipeline,
    runContext: RunContext,
    stats: FilterStepStats,
  ): EnvelopeStream
}
