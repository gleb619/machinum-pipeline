/**
 * Chapter length and oversize-threshold math shared by `@mt/filters` and `@mt/tools`.
 *
 * One definition of "chapter body", "average length" and "longer than average" so a filter
 * that keeps chapters and a tool that splits them cannot disagree. Pure functions only:
 * no engine, no I/O, no logging.
 */

/** Default `factor` for "longer than average": exceeds 1.5x the mean chapter length. */
export const DEFAULT_THRESHOLD_FACTOR = 1.5

/** Chapter body = the markdown with the leading `# ` H1 line removed. */
export function chapterBodyOf(markdown: string): string {
  return markdown.replace(/^#[ \t]+[^\r\n]*(?:\r?\n|$)/, '')
}

/** Character length of {@link chapterBodyOf}: the one length measure every consumer uses. */
export function bodyCharsOf(markdown: string): number {
  return chapterBodyOf(markdown).length
}

/** Arithmetic mean of `values`; `0` for an empty list (no division by zero). */
export function meanLength(values: readonly number[]): number {
  if (values.length === 0) return 0
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

/** Oversize threshold: `mean × factor`, the factor defaulting to {@link DEFAULT_THRESHOLD_FACTOR}. */
export function thresholdOf(mean: number, factor: number = DEFAULT_THRESHOLD_FACTOR): number {
  return mean * factor
}

/**
 * "Longer than average" test: strictly greater, so a length exactly at the threshold is not
 * oversized. The filter drops boundary lengths and the stats artefact marks them in-size.
 */
export function exceedsThreshold(length: number, threshold: number): boolean {
  return length > threshold
}

/**
 * Per-part target in characters for a chapter threshold: a chapter is split only when its
 * body exceeds this, into `ceil(body / target)` parts. Floored, matching the stats artefact's
 * fractional threshold; the splitter itself rejects a target below one character.
 */
export function splitTargetChars(threshold: number): number {
  return Math.floor(threshold)
}
