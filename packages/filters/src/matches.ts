import { itemOf } from '@mt/core'
import { defineBuiltinFilter, stringParam } from './builtin.js'

const compiled = new Map<string, RegExp>()

function regexOf(pattern: string): RegExp {
  const cached = compiled.get(pattern)
  if (cached !== undefined) return cached
  let regex: RegExp
  try {
    regex = new RegExp(pattern)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new TypeError(`filter://matches: invalid regular expression '${pattern}' — ${detail}`)
  }
  compiled.set(pattern, regex)
  return regex
}

/**
 * `filter://matches/<regex>` — keeps strings matching the pattern (unanchored, no flags).
 * A `/` inside the pattern must be percent-encoded as `%2F`. Non-string items drop;
 * an invalid pattern throws a `TypeError` instead of silently dropping everything.
 */
export const matches = defineBuiltinFilter({
  id: 'FT007',
  name: 'matches',
  description: 'Keeps strings matching a regular expression; drops non-string items',
  appliesTo: 'string',
  params: [{ name: 'pattern', in: 'path', type: 'string', required: true }],
  when: (ex, params) => {
    const regex = regexOf(stringParam(params, 'pattern'))
    const item = itemOf(ex)
    return typeof item === 'string' && regex.test(item)
  },
})
