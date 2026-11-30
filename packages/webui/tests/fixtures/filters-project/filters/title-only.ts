/**
 * Fixture module filter for `GET /api/filters` (T378): bound by `mt.json` as `filters.title-only`,
 * exported as a definition object so the catalogue sees its declared params and appliesTo.
 */
import type { FilterParamSpec } from '@mt/core'

export const params: readonly FilterParamSpec[] = [
  { name: 'lang', in: 'query', type: 'string', default: 'en' },
]

export default {
  description: 'Keeps chapters that carry a title',
  appliesTo: 'exchange' as const,
  when: (ex: { meta?: Record<string, unknown> }) =>
    typeof ex.meta?.title === 'string' && ex.meta.title !== '',
}
