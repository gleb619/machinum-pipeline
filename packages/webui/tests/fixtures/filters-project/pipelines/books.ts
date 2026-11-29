import { defineFilter, defineFilterAlias, itemOf, tryResolveFilter } from '@mt/core'
import type { Exchange, Filter, Pipeline, Source, Target } from '@mt/core'

/**
 * Fixture project for `GET /api/filters` (T378): real `Pipeline` objects whose `filter` steps
 * mirror what the DSL pushes (`{ name, uri, ref, params }`), plus the code registrations those URIs
 * resolve against. The builtin set lives in `@mt/filters`, which the backend may not import, so a
 * fixture filter stands in for it and the catalogue is asserted through the registry snapshot.
 */

/** Code-registered filter with one required path parameter (`filter://long-enough/<n>`). */
export const longEnough: Filter = defineFilter('long-enough')
  .describe('Keeps strings at least <n> characters long')
  .appliesTo('string')
  .params([{ name: 'n', in: 'path', type: 'number', required: true, min: 0 }])
  .when((ex, params) => String(itemOf(ex)).length >= Number(params.n))
  .register()

/** Stateful filter (`prepare`) with a defaulted query option (`filter://loud?min=<number>`). */
export const loud: Filter = defineFilter('loud')
  .describe('Drops character-spam lines')
  .appliesTo('string')
  .params([{ name: 'min', in: 'query', type: 'number', default: 8, min: 1 }])
  .prepare(async () => (ex) => String(itemOf(ex)).length > 0)
  .register()

/** Transparent alias in the same namespace: `filter://no-noise` -> `filter://loud?min=12`. */
export const noNoise = defineFilterAlias('no-noise')
  .to('filter://loud?min=12')
  .describe('Readable name for the anti-spam pass')
  .register()

const input: Source<string> = {
  uri: 'mock://in',
  lifestyle: 'resumable',
  async *start() {
    yield { item: 'one' }
  },
}

const output: Target<string> = {
  uri: 'mock://out',
  async open() {},
  async write() {},
  async close() {},
}

/** One named `filter://` step, in the shape `PipelineBuilder.filterStep()` pushes. */
export function filterStep(uri: string): { type: 'filter'; config: Record<string, unknown> } {
  const parsed = uri.slice('filter://'.length).split(/[/?]/)[0] ?? ''
  return {
    type: 'filter',
    config: { name: parsed, uri, ref: tryResolveFilter(uri), params: [] },
  }
}

export const books: Pipeline<string, string> = {
  id: 'books',
  retry: { max: 0, backoffMs: 0, strategy: 'fixed' },
  onError: 'fail-run',
  steps: [
    { type: 'source', config: { uri: 'mock://in', instance: input } },
    filterStep('filter://long-enough/20'),
    // An alias: the authored URI belongs to the alias row and to the filter it expands to.
    filterStep('filter://no-noise'),
    // A project name from `mt.json`: pending at definition time, resolved at step initialization.
    filterStep('filter://short'),
    // `.filter(predicate)` sugar shares the step type and has no catalogue name.
    {
      type: 'filter',
      config: {
        name: 'inline:books#5',
        uri: 'inline:books#5',
        predicate: (ex: Readonly<Exchange<string>>) => itemOf(ex) !== '',
      },
    },
    { type: 'target', config: { uri: 'mock://out', instance: output } },
  ],
}
