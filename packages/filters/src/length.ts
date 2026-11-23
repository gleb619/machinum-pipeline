import { defineBuiltinFilter, numberParam, stringItem } from './builtin.js'

const LENGTH_PARAMS = [{ name: 'n', in: 'path', type: 'number', required: true, min: 0 }] as const

/**
 * `filter://min-length/<n>` — keeps strings at least `n` characters long.
 *
 * Length is JavaScript `String.length`: UTF-16 code units, so astral characters (emoji)
 * count as two. Non-string items drop.
 */
export const minLength = defineBuiltinFilter({
  id: 'FT015',
  name: 'min-length',
  description:
    'Keeps strings at least <n> characters long (UTF-16 code units); drops non-string items',
  appliesTo: 'string',
  params: LENGTH_PARAMS,
  when: (ex, params) => {
    const value = stringItem(ex)
    return value !== undefined && value.length >= numberParam(params, 'n')
  },
})

/**
 * `filter://max-length/<n>` — keeps strings at most `n` characters long.
 *
 * Length is JavaScript `String.length`: UTF-16 code units, so astral characters (emoji)
 * count as two. Non-string items drop.
 */
export const maxLength = defineBuiltinFilter({
  id: 'FT016',
  name: 'max-length',
  description:
    'Keeps strings at most <n> characters long (UTF-16 code units); drops non-string items',
  appliesTo: 'string',
  params: LENGTH_PARAMS,
  when: (ex, params) => {
    const value = stringItem(ex)
    return value !== undefined && value.length <= numberParam(params, 'n')
  },
})
