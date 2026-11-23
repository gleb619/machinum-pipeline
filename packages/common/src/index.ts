/**
 * `@mt/common` — pure helpers shared by `@mt/filters` and `@mt/tools`.
 *
 * Must not import `@mt/filters` or `@mt/tools`; helpers land here only once they are
 * genuinely shared by both.
 */
export {
  DEFAULT_THRESHOLD_FACTOR,
  bodyCharsOf,
  chapterBodyOf,
  exceedsThreshold,
  meanLength,
  splitTargetChars,
  thresholdOf,
} from './chapter-threshold.js'
