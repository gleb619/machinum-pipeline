import { definePipeline, defineProcess } from '@mt/core'
// Registers every builtin `filter://` implementation process-wide. Nothing in the `mt`
// runtime imports this package yet (T340), so a pipeline that uses builtins imports it itself.
import '@mt/filters'
import { createSplitChapterTool, writeSplitOutputs } from '@mt/tools'
import '@mt/waypoint'
import { filterOutputUri, statsPath } from '../lib/config.js'

/**
 * Phase 1b — filtering: chapter cleanup before any translator or splitter sees the text.
 *
 * Junk chapters are dropped as values, not errors, so a dirty book degrades instead of failing
 * the run. Everything here is deterministic and offline: no LLM calls.
 *
 *   books/book2 → non-empty → min-length → (inline guard) → md/
 *   books/book2 → non-empty → min-length → series-filter → split → md/
 */

/** Chapters shorter than this are not worth translating. */
const MIN_CHAPTER_CHARS = 200

/**
 * Drop blank chapters, then trivial ones, then anything without a positive chapter number.
 * The inline `.filter()` shows the registry-free form for a one-off guard.
 */
export const cleanup = definePipeline({ id: 'practical-filter-cleanup' })
  .from('@book2-chapters')
  .subflow('filter://non-empty')
  .subflow(`filter://min-length/${MIN_CHAPTER_CHARS}`)
  .filter((ex) => Number(ex.meta.chapterNum) > 0)
  .to(filterOutputUri('cleanup'))

const splitChapter = createSplitChapterTool({ statsPath })

const splitChild = definePipeline({ id: 'practical-filter-split-child' }).use(splitChapter)

const splitAggregateChild = definePipeline({ id: 'practical-filter-split-aggregate' }).use(
  writeSplitOutputs,
)

/**
 * Keep only chapters longer than 1.5x the book average (`filter://series-filter`, the readable
 * alias of `filter://chapter-longer-than-avg?factor=1.5`) and hand exactly those to the split
 * tool, so the splitter never inspects a chapter it cannot split.
 *
 * Needs `schema/stats.json` — run `runner:stats` first, like the `split` stage.
 */
export const seriesSplit = definePipeline({ id: 'practical-filter-series-split' })
  .from('@book2-chapters')
  .subflow('filter://non-empty')
  .subflow(`filter://min-length/${MIN_CHAPTER_CHARS}`)
  .subflow('filter://series-filter')
  .subflow('batch://members', splitChild)
  .subflow('batch://?size=1000', splitAggregateChild)
  .to(filterOutputUri('series-split'))

export default defineProcess([cleanup, seriesSplit], { id: 'practical-filtering' })
