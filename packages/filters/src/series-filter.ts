import { defineBuiltinFilterAlias } from './builtin.js'

/** Canonical target of the series filter: chapters longer than 1.5x the average. */
export const SERIES_FILTER_TARGET = 'filter://chapter-longer-than-avg?factor=1.5'

/**
 * `filter://series-filter` — the readable name for the series-split use case: keep only
 * chapters longer than 1.5x the average, so a downstream split tool breaks them into parts.
 *
 * A transparent alias: no engine node, no runtime cost, resolved through the same registry.
 */
export const seriesFilter = defineBuiltinFilterAlias({
  id: 'FT018',
  alias: 'series-filter',
  target: SERIES_FILTER_TARGET,
  description: 'Keeps chapters longer than 1.5x the average length (series split)',
})
