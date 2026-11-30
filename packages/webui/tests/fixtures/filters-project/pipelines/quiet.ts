import type { Pipeline } from '@mt/core'
import { filterStep } from './books.js'

/**
 * Second fixture module: reuses `filter://long-enough` (one row, two pipelines), reaches a filter
 * through a nested subflow child, and names a filter nothing registers.
 */

const source = { uri: 'mock://in', lifestyle: 'resumable' as const, async *start() {} }
const sink = { uri: 'mock://out', async open() {}, async write() {}, async close() {} }

/** Child of the subflow step below: the catalogue walks nested pipelines. */
const children: Pipeline<string, string> = {
  id: 'quiet-children',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [filterStep('filter://loud?min=4')],
}

export const quiet: Pipeline<string, string> = {
  id: 'quiet',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mock://in', instance: source } },
    filterStep('filter://long-enough/500'),
    // A name with neither a code registration nor an `mt.json` declaration.
    filterStep('filter://ghost'),
    { type: 'subflow', config: { pipeline: children } },
    { type: 'target', config: { uri: 'mock://out', instance: sink } },
  ],
}
