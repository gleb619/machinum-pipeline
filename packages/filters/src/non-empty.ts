import { isEmptyValue, itemOf } from '@mt/core'
import { defineBuiltinFilter } from './builtin.js'

/**
 * `filter://non-empty` — keeps values `isEmptyValue()` calls non-empty.
 *
 * `null`/`undefined`, blank strings and empty arrays drop; `0` and `false` stay
 * (they carry data, they are just falsy).
 */
export const nonEmpty = defineBuiltinFilter({
  id: 'FT006',
  name: 'non-empty',
  description: 'Keeps non-empty values (drops null, blank strings and empty arrays)',
  appliesTo: 'exchange',
  when: (ex) => !isEmptyValue(itemOf(ex)),
})
