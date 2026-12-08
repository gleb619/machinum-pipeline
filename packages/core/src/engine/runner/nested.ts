import { createBatchScope } from '../../batch-scope.js'
import type {
  Envelope,
  Pipeline,
  PipelineInterceptor,
  PipelineStep,
  RunContext,
  Splitter,
} from '../../types.js'
import {
  cloneEnvelopeForFork,
  drainStream,
  fanOut,
  singleEnvelope,
  stampFanOutOutputs,
} from './streams-helpers.js'
import { RunnerStreams } from './streams.js'
import type { EnvelopeStream } from './types.js'

/**
 * Nested pipeline streams: batch scopes, sequential and parallel forks, split subflows and
 * inline/self-contained subflows.
 */
export abstract class RunnerNested extends RunnerStreams {
  /**
   * Batch scope — run the nested pipeline once per package, then continue the outer stream with
   * the ORIGINAL member envelopes (patched by whatever the child committed through
   * `batch://return`: group variable edits reach every member, a group payload array of the same
   * length zips back onto them by index, an explicit member commit wins). The package envelope is
   * the child's INPUT stream, so a child that starts with `.use(...)` needs no `.from()`;
   * `batch://group` / `batch://members` are the optional explicit views for multi-stage work.
   *
   * The scope state is in-memory only: after a crash the package is re-formed from the outer
   * source cursor and the nested pipeline runs again for it. Each package gets its own checkpoint
   * node like a fork.
   */
  protected batchScopeStream(
    nested: Pipeline,
    grouped: EnvelopeStream,
    stepId: string,
    size: number,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const runner = this
    // One committed package per `size` written members: a resumed run re-enters the
    // package node of the interrupted group instead of minting a duplicate `batch-0`.
    let groupIndex = Math.floor(this.nestedStart(runContext) / size)

    return (async function* () {
      for await (const folded of grouped) {
        const nodeId = `${stepId}/batch-${groupIndex++}`
        const scope = createBatchScope(folded)
        const childContext: RunContext = {
          ...runner.enterNested(runContext, nodeId, nested.id),
          batchScope: scope,
        }
        try {
          const childStream = await runner.buildStream(
            nested,
            singleEnvelope(folded),
            childContext,
            interceptors,
          )
          if (childStream) await drainStream(childStream)
          if (scope.commits === 0) {
            runner
              .logger(nodeId)
              .warn(`Batch scope '${nested.id}' never wrote to batch://return - members unchanged`)
          }
          await runner.completeNested(nodeId)
        } catch (error) {
          runner.failNested(nodeId, error as Error)
          throw error
        }
        for (const member of scope.result()) yield member as Envelope<unknown>
      }
    })()
  }

  /**
   * Sequential fork — run the child pipeline per parent envelope and merge results back
   * into the parent stream. Each envelope gets its own checkpoint node.
   */
  protected forkStream(
    step: PipelineStep,
    sourceStream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const subPipeline = step.config.pipeline as Pipeline
    const runner = this
    // The durable cursor counts finished fork children: reusing it as the starting ordinal
    // keys a resumed envelope to its recorded node instead of a duplicate `fork-0`.
    let forkIndex = this.nestedStart(runContext)

    return (async function* () {
      if (!sourceStream) return
      for await (const env of sourceStream) {
        const nodeId = `${stepId}/fork-${forkIndex++}`
        const childContext = runner.enterNested(runContext, nodeId, subPipeline.id)

        try {
          const childStream = await runner.buildStream(
            subPipeline,
            singleEnvelope(env),
            childContext,
            interceptors,
          )
          // A branch is a 1 → N fan-out of its parent: only the last output completes the item.
          const outputs: Envelope<unknown>[] = []
          if (childStream) {
            for await (const out of childStream) outputs.push(out)
          }
          for (const out of stampFanOutOutputs(env, outputs)) yield out
          await runner.completeNested(nodeId)
        } catch (error) {
          runner.failNested(nodeId, error as Error)
          throw error
        }
      }
    })()
  }

  /**
   * Split subflow — fan the parent stream out 1 → N through a registered splitter and run
   * the child pipeline synchronously as a side branch.
   *
   * For every parent envelope the splitter produces child envelopes; the child pipeline
   * consumes them completely before the parent envelope is yielded downstream UNCHANGED
   * (the split is a synchronous side branch — the parent's cardinality is preserved).
   * One nested child run spans the whole step, fed by a lockstep queue: a buffer target
   * inside the child therefore opens exactly once per stage (reset at stage start, append
   * per envelope), and a single checkpoint node (`<stepId>/split-branch`) covers the
   * branch, like a self-contained subflow. A child failure fails the run.
   */
  protected splitSubflowStream(
    splitter: Splitter<unknown>,
    subPipeline: Pipeline,
    sourceStream: EnvelopeStream,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const runner = this
    const stepRun = this.stepRunContext(runContext, stepId)
    return (async function* () {
      const nodeId = `${stepId}/split-branch`
      const childContext = runner.enterNested(runContext, nodeId, subPipeline.id)
      const queue: Envelope<unknown>[] = []
      let producerDone = false
      let childError: { error: unknown } | null = null
      let wakeConsumer: (() => void) | null = null
      let wakeProducer: (() => void) | null = null

      // Accessor indirection: reading the failure through a function call stops TypeScript
      // from narrowing the closure-captured `childError` to `never`.
      const failure = (): { error: unknown } | null => childError
      const fail = (error: unknown): void => {
        childError = { error }
        wakeProducer = nudge(wakeProducer)
        wakeConsumer = nudge(wakeConsumer)
      }

      const wait = (register: (wake: () => void) => void): Promise<void> =>
        new Promise<void>((resolve) => register(() => resolve()))
      const nudge = (slot: (() => void) | null): (() => void) | null => {
        slot?.()
        return null
      }

      /**
       * The child pipeline's input: queued child envelopes in parent order until the
       * producer finishes (or the branch fails, which surfaces as a throw here).
       */
      async function* childInput(): EnvelopeStream {
        while (true) {
          const next = queue.shift()
          if (next) {
            if (queue.length === 0) wakeProducer = nudge(wakeProducer)
            yield next
            continue
          }
          const failed = failure()
          if (producerDone || failed) {
            if (failed) throw failed.error
            return
          }
          await wait((wake) => {
            wakeConsumer = wake
          })
        }
      }

      const pumping = (async () => {
        const childStream = await runner.buildStream(
          subPipeline,
          childInput(),
          childContext,
          interceptors,
        )
        if (childStream) await drainStream(childStream)
      })()
      pumping.catch((error: unknown) => {
        fail(error)
      })

      try {
        for await (const env of sourceStream) {
          const items = await splitter.split(env, { run: stepRun })
          for (const child of fanOut(env, items)) queue.push(child)
          wakeConsumer = nudge(wakeConsumer)
          // Lockstep: hold the parent envelope until the branch processed its children.
          while (queue.length > 0 && !failure()) {
            await wait((wake) => {
              wakeProducer = wake
            })
          }
          const failed = failure()
          if (failed) throw failed.error
          yield env
        }
        producerDone = true
        wakeConsumer = nudge(wakeConsumer)
        await pumping
        await runner.completeNested(nodeId)
      } catch (error) {
        producerDone = true
        // Record the failure (even if the branch already failed with the same error) so the
        // consumer's input stream stops instead of waiting forever.
        fail(error)
        runner.failNested(nodeId, error instanceof Error ? error : new Error(String(error)))
        throw error
      }
    })()
  }

  /**
   * Parallel fork — run every branch concurrently for each parent envelope.
   *
   * - Concurrency: branch tasks start together and each drains its own branch stream;
   *   `Promise.allSettled` waits for every branch before the parent continues or fails.
   * - Isolation: every branch receives its own deep-cloned envelope (payload and item
   *   variable relinked), so in-place mutations stay branch-local.
   * - Checkpoints: one nested node per parent/branch is created up front in declaration
   *   order (`<stepId>/fork-<parent>/branch-<branch>`), then marked done/failed after all
   *   branches settle.
   * - Merge: outputs are buffered per branch and emitted in declaration order (parent 0's
   *   branches, then parent 1's, ...), independent of branch completion timing.
   * - Errors: all branches are accounted for before the first rejection (declaration order)
   *   is rethrown, so a failed branch can never be silently swallowed.
   */
  protected parallelForkStream(
    branches: readonly Pipeline[],
    sourceStream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): EnvelopeStream {
    const runner = this
    // Every finished parent wrote one output per branch: the committed cursor locates the
    // first parent whose branches did not all commit, so its nodes are reused on resume.
    let parentIndex = Math.floor(this.nestedStart(runContext) / Math.max(1, branches.length))

    return (async function* () {
      if (!sourceStream) return

      for await (const env of sourceStream) {
        const currentParentIndex = parentIndex++

        // Create all checkpoint nodes before any concurrent work starts. `enterNested`
        // mutates the shared checkpoint tree synchronously, so declaration order wins.
        const prepared = branches.map((branch, branchIndex) => {
          const nodeId = `${stepId}/fork-${currentParentIndex}/branch-${branchIndex}`
          return {
            branch,
            nodeId,
            childContext: runner.enterNested(runContext, nodeId, branch.id),
          }
        })

        const drainBranch = async (
          branch: (typeof prepared)[number],
        ): Promise<Envelope<unknown>[]> => {
          const isolatedEnvelope = cloneEnvelopeForFork(env)
          const outputs: Envelope<unknown>[] = []
          const childStream = await runner.buildStream(
            branch.branch,
            singleEnvelope(isolatedEnvelope),
            branch.childContext,
            interceptors,
          )
          if (childStream) {
            for await (const output of childStream) outputs.push(output)
          }
          return outputs
        }

        const settlements = await Promise.allSettled(prepared.map((branch) => drainBranch(branch)))

        // Mark every branch after all of them settled, then surface the first failure in
        // declaration order. Successful branch output is buffered, never partially merged.
        for (const [branchIndex, settlement] of settlements.entries()) {
          const branch = prepared[branchIndex]
          if (!branch) continue
          if (settlement.status === 'fulfilled') {
            await runner.completeNested(branch.nodeId)
          } else {
            runner.failNested(
              branch.nodeId,
              settlement.reason instanceof Error
                ? settlement.reason
                : new Error(String(settlement.reason)),
            )
          }
        }
        for (const settlement of settlements) {
          if (settlement.status === 'rejected') throw settlement.reason
        }

        // Every branch is a fan-out of the same parent envelope: only the very last output
        // completes the source item, or a failure on a later branch would skip it on resume.
        const outputs = settlements.flatMap((settlement) =>
          settlement.status === 'fulfilled' ? settlement.value : [],
        )
        for (const output of stampFanOutOutputs(env, outputs)) yield output
      }
    })()
  }

  /**
   * Subflow — run a child pipeline inside the parent's stream.
   *
   * A sub-pipeline that declares its own `source` is self-contained: it runs as a nested
   * orchestration step and leaves the parent stream untouched. A steps-only sub-pipeline
   * is an inline transform: its steps are spliced into the parent stream.
   */
  protected async subflowStream(
    step: PipelineStep,
    upstream: EnvelopeStream | null,
    stepId: string,
    runContext: RunContext,
    interceptors: readonly PipelineInterceptor[],
  ): Promise<EnvelopeStream | null> {
    const subPipeline = step.config.pipeline as Pipeline
    const nodeId = `${stepId}/subflow`
    const selfContained = subPipeline.steps.some((s) => s.type === 'source')

    if (!selfContained) {
      const childContext = this.enterNested(runContext, nodeId, subPipeline.id)
      const childStream = await this.buildStream(subPipeline, upstream, childContext, interceptors)
      return this.trackNested(nodeId, childStream)
    }

    this.logger(stepId).debug(
      `Running self-contained sub-pipeline: ${subPipeline.id} (parent stream unchanged)`,
    )

    const runner = this
    return (async function* () {
      // Upstream first: the nested run happens once the preceding stream is consumed,
      // so side effects land in declaration order — not while the stream is being built.
      if (upstream) {
        for await (const env of upstream) {
          yield env
        }
      }

      const childContext = runner.enterNested(runContext, nodeId, subPipeline.id)
      try {
        const childStream = await runner.buildStream(subPipeline, null, childContext, interceptors)
        if (childStream) {
          await drainStream(childStream)
        }
        await runner.completeNested(nodeId)
      } catch (error) {
        runner.failNested(nodeId, error as Error)
        throw error
      }
    })()
  }
}
