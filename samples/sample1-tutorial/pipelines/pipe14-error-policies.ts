import { annotate, definePipeline, defineTool, itemOf, log, useCase, withItem } from '@mt/core'
import '@mt/waypoint'

/**
 * PIPE 14 — error policies: what ONE failing item does to the run.
 *
 * A tool that throws after its retries is an *item* error, and `onError` (tool step >
 * pipeline > `mt.json` defaults) decides what the run makes of it. The same flow twice,
 * one policy apart:
 *
 *   range://1..6 → quality gate (item 4 is poisoned) → jsonl://…
 *     skip-item    items 1,2,3,5,6 reach the target, the run ends `done`
 *     fail-run     the stream aborts at item 4, the run ends `failed`
 *     dead-letter  items 1,2,3,5,6 reach the target, item 4 lands in
 *                  .mt/runs/<id>/dead-letter.jsonl, the run ends `done`
 *
 * The gate fails on a marker item, so the outcome is deterministic and needs no LLM. A
 * dropped item is logged twice by the engine (`failed after retries` at ERROR, `skipping
 * item` at WARN) and then disappears from the stream — the target never sees it, so
 * `skipped` items show up as a shorter output file, never as a hole in it. The third
 * policy, `dead-letter`, drops the item the same way but appends the envelope plus its
 * error to `.mt/runs/<id>/dead-letter.jsonl` first.
 */

/** The marker item: the gate rejects it on every attempt. */
const POISONED = 4

/** Pipeline-level retry, overridden per variant below: retries happen, waiting does not. */
const NO_WAIT = { max: 1, backoffMs: 0, strategy: 'fixed' as const }

const qualityGate = defineTool<number, number>({
  name: 'pipe14-quality-gate',
  version: '1.0.0',
  description: 'Scales an item by ten; rejects the poisoned marker item.',
  async invoke(env) {
    if (itemOf(env) === POISONED) {
      throw new Error(`item ${POISONED} rejected by the quality gate`)
    }
    return withItem(env, itemOf(env) * 10)
  },
})

/**
 * `skip-item` — the failure is an outcome, not a verdict on the run.
 *
 * The override sits on the step, not the pipeline: one tool's failures are skipped while
 * every other step keeps the default `fail-run`, so a broken source or target still fails.
 */
export const skipItemPipeline = definePipeline({ id: 'pipe14-skip-item', retry: NO_WAIT })
  .from('range://1..6')
  .use(qualityGate, { onError: 'skip-item' })
  .tap((env) => log.info('pipe14 item survived', { survived: itemOf(env) }))
  .to('jsonl://./input/error-policies-skip.jsonl')

/**
 * `fail-run` — the same input, the default policy: the throw leaves the step instead of
 * dropping the envelope, so the stream aborts and the run ends `failed`. The target still
 * closes (in a `finally`), which commits exactly the envelopes that arrived before the
 * failure — items 1, 2 and 3 here — and nothing past the poisoned item.
 */
export const failRunPipeline = definePipeline({ id: 'pipe14-fail-run', retry: NO_WAIT })
  .from('range://1..6')
  .use(qualityGate)
  .tap((env) => log.info('pipe14 item survived', { survived: itemOf(env) }))
  .to('jsonl://./input/error-policies-fail.jsonl')

/**
 * `dead-letter` — the item leaves the stream exactly like `skip-item`, but not silently: the
 * envelope and the error that killed it are appended to `.mt/runs/<id>/dead-letter.jsonl`
 * first, so a dropped item can be inspected (and replayed) after the run is `done`.
 */
export const deadLetterPipeline = definePipeline({ id: 'pipe14-dead-letter', retry: NO_WAIT })
  .from('range://1..6')
  .use(qualityGate, { onError: 'dead-letter' })
  .tap((env) => log.info('pipe14 item survived', { survived: itemOf(env) }))
  .to('jsonl://./input/error-policies-dead-letter.jsonl')

annotate(skipItemPipeline, useCase('UC018', { name: 'Skip item on error' }))
annotate(deadLetterPipeline, useCase('UC019', { name: 'Route failures to dead-letter' }))

export default skipItemPipeline
