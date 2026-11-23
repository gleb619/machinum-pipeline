import { defineBuiltinFilter, numberParam, numericItem, rangeParam } from './builtin.js'

/** `filter://odd` — keeps odd integers; non-integers and non-numbers drop. */
export const odd = defineBuiltinFilter({
  id: 'FT001',
  name: 'odd',
  description: 'Keeps odd integers; drops non-integer and non-numeric items',
  appliesTo: 'number',
  when: (ex) => {
    const value = numericItem(ex)
    return value !== undefined && Number.isInteger(value) && value % 2 !== 0
  },
})

/** `filter://even` — keeps even integers; non-integers and non-numbers drop. */
export const even = defineBuiltinFilter({
  id: 'FT002',
  name: 'even',
  description: 'Keeps even integers; drops non-integer and non-numeric items',
  appliesTo: 'number',
  when: (ex) => {
    const value = numericItem(ex)
    return value !== undefined && Number.isInteger(value) && value % 2 === 0
  },
})

/** `filter://gt/<n>` — keeps numbers strictly greater than `n`. */
export const gt = defineBuiltinFilter({
  id: 'FT003',
  name: 'gt',
  description: 'Keeps numbers greater than <n>; drops non-numeric items',
  appliesTo: 'number',
  params: [{ name: 'n', in: 'path', type: 'number', required: true }],
  when: (ex, params) => {
    const threshold = numberParam(params, 'n')
    const value = numericItem(ex)
    return value !== undefined && value > threshold
  },
})

/** `filter://lt/<n>` — keeps numbers strictly less than `n`. */
export const lt = defineBuiltinFilter({
  id: 'FT004',
  name: 'lt',
  description: 'Keeps numbers less than <n>; drops non-numeric items',
  appliesTo: 'number',
  params: [{ name: 'n', in: 'path', type: 'number', required: true }],
  when: (ex, params) => {
    const threshold = numberParam(params, 'n')
    const value = numericItem(ex)
    return value !== undefined && value < threshold
  },
})

/** `filter://between/<a>..<b>` — keeps numbers inside `[a, b]` (inclusive). */
export const between = defineBuiltinFilter({
  id: 'FT005',
  name: 'between',
  description: 'Keeps numbers inside <a>..<b> (inclusive); drops non-numeric items',
  appliesTo: 'number',
  params: [{ name: 'range', in: 'path', type: 'range', required: true }],
  when: (ex, params) => {
    const { from, to } = rangeParam(params, 'range')
    const value = numericItem(ex)
    return value !== undefined && value >= from && value <= to
  },
})
