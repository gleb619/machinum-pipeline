import { defineBuiltinFilter, stringParam } from './builtin.js'

/** `filter://id-starts/<prefix>` — keeps exchanges whose `id` starts with the prefix. */
export const idStarts = defineBuiltinFilter({
  id: 'FT008',
  name: 'id-starts',
  description: 'Keeps exchanges whose id starts with <prefix>',
  appliesTo: 'exchange',
  params: [{ name: 'prefix', in: 'path', type: 'string', required: true }],
  when: (ex, params) => {
    const prefix = stringParam(params, 'prefix')
    return typeof ex.id === 'string' && ex.id.startsWith(prefix)
  },
})
