/**
 * The chapter contract shared by the `chapter://` source and the `@mt/tools` stages.
 * It lives in core because `@mt/waypoint` may not import `@mt/tools`.
 */

/** One chapter heading: `# Chapter N` or `# Глава N`. */
const CHAPTER_HEADING_RE = /^#\s*(?:Chapter|Глава)\s+(\d+)\b/im

/** Chapter number from a `# Chapter N` / `# Глава N` heading; `undefined` when the document has none. */
export function chapterHeadingNumber(markdown: string): number | undefined {
  const digits = CHAPTER_HEADING_RE.exec(markdown)?.[1]
  if (digits === undefined) return undefined
  const value = Number.parseInt(digits, 10)
  return Number.isFinite(value) ? value : undefined
}

/** Parsed `MT_ONLY_CHAPTERS` ("1,3"); `undefined` = no narrowing. Invalid entries are dropped. */
export function chapterSelection(
  env?: Record<string, string | undefined>,
): Set<number> | undefined {
  const nums = (env?.MT_ONLY_CHAPTERS ?? '')
    .split(',')
    .map((entry) => Number(entry.trim()))
    .filter((entry) => Number.isInteger(entry) && entry > 0)
  return nums.length > 0 ? new Set(nums) : undefined
}
