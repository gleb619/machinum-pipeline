import { defineBuiltinFilter, stringItem } from './builtin.js'

/**
 * `filter://non-blank` — drops empty and whitespace-only strings.
 *
 * Works on any string item, so it composes with split sub-sources that emit one line per
 * envelope. Non-string items drop instead of throwing.
 */
export const nonBlank = defineBuiltinFilter({
  id: 'FT009',
  name: 'non-blank',
  description: 'Drops empty and whitespace-only strings; drops non-string items',
  appliesTo: 'string',
  when: (ex) => {
    const value = stringItem(ex)
    return value !== undefined && value.trim().length > 0
  },
})
