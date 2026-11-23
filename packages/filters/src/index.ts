/**
 * `@mt/filters` — builtin `filter://` implementations and their `FT###` annotations.
 *
 * Importing this package registers the builtins as a side effect, like `@mt/waypoint`.
 * Concrete filters live here only; `@mt/core` owns the registry and builders.
 */
import type { BuiltinFilterAliasDefinition, BuiltinFilterDefinition } from './builtin.js'
import { chapterLongerThanAvg } from './chapter-longer-than-avg.js'
import { idStarts } from './id-starts.js'
import { maxLength, minLength } from './length.js'
import { matches } from './matches.js'
import { noAds } from './no-ads.js'
import { noBoilerplate } from './no-boilerplate.js'
import { noRepetition } from './no-repetition.js'
import { noTypoSymbols } from './no-typo-symbols.js'
import { noUrl } from './no-url.js'
import { nonBlank } from './non-blank.js'
import { nonEmpty } from './non-empty.js'
import { between, even, gt, lt, odd } from './numeric.js'
import { preprocessNeeded } from './preprocess-needed.js'
import { SERIES_FILTER_TARGET, seriesFilter } from './series-filter.js'

export {
  defineBuiltinFilter,
  defineBuiltinFilterAlias,
} from './builtin.js'
export type {
  BuiltinFilterAliasOptions,
  BuiltinFilterDefinition,
  BuiltinFilterAliasDefinition,
  BuiltinFilterOptions,
  NumericRange,
} from './builtin.js'
export { chapterLongerThanAvg } from './chapter-longer-than-avg.js'
export { idStarts } from './id-starts.js'
export { maxLength, minLength } from './length.js'
export { matches } from './matches.js'
export { noAds } from './no-ads.js'
export { noBoilerplate } from './no-boilerplate.js'
export { noRepetition } from './no-repetition.js'
export { noTypoSymbols } from './no-typo-symbols.js'
export { noUrl } from './no-url.js'
export { nonBlank } from './non-blank.js'
export { nonEmpty } from './non-empty.js'
export { between, even, gt, lt, odd } from './numeric.js'
export { preprocessNeeded } from './preprocess-needed.js'
export { SERIES_FILTER_TARGET, seriesFilter } from './series-filter.js'

/** Every builtin in registration order — the catalogue source. */
export const BUILTIN_FILTERS: readonly BuiltinFilterDefinition[] = Object.freeze([
  odd,
  even,
  gt,
  lt,
  between,
  nonEmpty,
  matches,
  idStarts,
  nonBlank,
  noUrl,
  noAds,
  noBoilerplate,
  noRepetition,
  noTypoSymbols,
  minLength,
  maxLength,
  chapterLongerThanAvg,
  preprocessNeeded,
])

/** Every builtin alias in registration order — the catalogue source. */
export const BUILTIN_FILTER_ALIASES: readonly BuiltinFilterAliasDefinition[] = Object.freeze([
  seriesFilter,
])
