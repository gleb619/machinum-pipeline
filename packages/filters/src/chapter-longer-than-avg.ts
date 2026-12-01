import {
  DEFAULT_THRESHOLD_FACTOR,
  bodyCharsOf,
  exceedsThreshold,
  meanLength,
  thresholdOf,
} from '@mt/common'
import type { Exchange, FilterParams, FilterPredicate } from '@mt/core'
import { itemOf, itemsOf } from '@mt/core'
import { defineBuiltinFilter, numberParam } from './builtin.js'
import type { BuiltinFilterDefinition } from './builtin.js'

/**
 * Chapter text of one stream member. Chapter items are plain markdown strings; the
 * envelope-shaped member form is tolerated so a batch package of chapter envelopes works too,
 * whether the member is a loose `{ item }` literal or a real Exchange (payload carried by the
 * `item` variable - there is no `Exchange.item` field). Anything else has no measurable length
 * and is dropped (`undefined`).
 */
function chapterTextOf(member: unknown): string | undefined {
  if (typeof member === 'string') return member
  if (typeof member === 'object' && member !== null) {
    const loose = (member as { item?: unknown }).item
    if (typeof loose === 'string') return loose
    const variable = itemOf(member as Exchange<unknown>)
    if (typeof variable === 'string') return variable
  }
  return undefined
}

/** Length of one member, `undefined` when the member carries no chapter text. */
function memberLength(member: unknown): number | undefined {
  const text = chapterTextOf(member)
  return text === undefined ? undefined : bodyCharsOf(text)
}

/**
 * Length of one envelope's payload. A package contributes each of its `items[]` members;
 * a plain envelope contributes `itemOf(env)`. Non-text payloads contribute nothing.
 */
function lengthsOf(env: Readonly<Exchange<unknown>>): number[] {
  const members = itemsOf(env)
  const lengths: number[] = []
  for (const member of members) {
    const length = memberLength(member)
    if (length !== undefined) lengths.push(length)
  }
  return lengths
}

/**
 * `filter://chapter-longer-than-avg?factor=1.5` — keeps only chapters whose body length
 * exceeds `factor ×` the average chapter length of the stream segment.
 *
 * Made for the series-split use case: a downstream split tool breaks the kept (oversized)
 * chapters into parts. Length is the body without the leading H1 (`@mt/common`
 * `bodyCharsOf`), the same measure `@mt/tools` uses to mark chapters oversized.
 *
 * The average is derived by `prepare`, so it covers the whole segment this attempt sees and
 * is re-derived on resume (never persisted). Batch packages contribute their members.
 *
 * Boundary: strictly greater — a chapter exactly at `factor × mean` is dropped. An empty or
 * text-free segment yields a zero threshold, so only an empty chapter drops.
 */
export const chapterLongerThanAvg: BuiltinFilterDefinition = defineBuiltinFilter({
  id: 'FT017',
  name: 'chapter-longer-than-avg',
  description:
    'Keeps chapters whose body exceeds <factor>x the average chapter length of the stream (default 1.5; series split); drops non-text items',
  appliesTo: 'string',
  params: [
    { name: 'factor', in: 'query', type: 'number', default: DEFAULT_THRESHOLD_FACTOR, min: 0 },
  ],
  prepare: async (input, params: FilterParams): Promise<FilterPredicate> => {
    const factor = numberParam(params, 'factor')
    const lengths: number[] = []
    for await (const env of input) lengths.push(...lengthsOf(env))
    const threshold = thresholdOf(meanLength(lengths), factor)
    return (ex) => {
      const length = memberLength(itemOf(ex))
      return length !== undefined && exceedsThreshold(length, threshold)
    }
  },
})
