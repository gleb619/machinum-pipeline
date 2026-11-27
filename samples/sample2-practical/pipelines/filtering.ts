import { definePipeline, defineProcess } from '@mt/core'
// Registers every builtin `filter://` implementation process-wide. The `mt` runtime registers them
// too; the explicit import keeps this module self-contained as a bare library import.
import '@mt/filters'
import {
  collectChapterStats,
  createSplitChapterTool,
  tokenCounterBatchCached,
  wordCounter,
  writeSplitOutputs,
  writeStats,
} from '@mt/tools'
import '@mt/waypoint'
import { minChapterChars } from '../lib/config.js'

/**
 * Phase 1b — filtering: chapter cleanup before any translator or splitter sees the text.
 *
 * Junk chapters are dropped as values, not errors, so a dirty book degrades instead of failing
 * the run. Everything here is deterministic and offline: no LLM calls.
 *
 *   books/book2 → non-empty → min-length → (inline guard) → md/
 *   books/book2 → non-empty → min-length → series-filter → split → md/
 */

/**
 * Chapters shorter than this are not worth translating. Resolved at module load
 * (fail fast on a bad value): env `MT_MIN_CHAPTER_CHARS` → mt.json
 * `filter.minChapterChars` → core `DEFAULT_MIN_CHAPTER_CHARS`.
 */
const MIN_CHAPTER_CHARS = minChapterChars()

/**
 * Drop blank chapters, then trivial ones, then anything without a positive chapter number.
 * The inline `.filter()` shows the registry-free form for a one-off guard.
 */
export const cleanup = definePipeline({ id: 'practical-filter-cleanup' })
  .from('@book2')
  .subflow('filter://non-empty')
  .subflow(`filter://min-length/${MIN_CHAPTER_CHARS}`)
  .filter((ex) => Number(ex.meta.chapterNum) > 0)
  .to('md://./chapters/filtered/cleanup')

/** Measure every chapter of the book → `schema/stats.json`, the splitter's threshold source. */
const statsMeasureChild = definePipeline({ id: 'practical-filter-stats-measure' })
  .use(wordCounter)
  .use(tokenCounterBatchCached)
  .use(collectChapterStats)

const statsAggregateChild = definePipeline({
  id: 'practical-filter-stats-aggregate',
}).use(writeStats)

const seriesStats = definePipeline({ id: 'practical-filter-series-stats' })
  .from('@book2')
  .subflow('batch://members', statsMeasureChild)
  .subflow('batch://', statsAggregateChild)
  .to('@schema')

const splitChapter = createSplitChapterTool()

const splitChild = definePipeline({ id: 'practical-filter-split-child' }).use(splitChapter)

const splitAggregateChild = definePipeline({ id: 'practical-filter-split-aggregate' }).use(
  writeSplitOutputs,
)

/**
 * Keep only chapters longer than 1.5x the book average (`filter://series-filter`, the readable
 * alias of `filter://chapter-longer-than-avg?factor=1.5`) and hand exactly those to the split
 * tool, so the splitter never inspects a chapter it cannot split.
 */
const seriesSplitRun = definePipeline({ id: 'practical-filter-series-split-run' })
  .from('@book2')
  .subflow('filter://non-empty')
  .subflow(`filter://min-length/${MIN_CHAPTER_CHARS}`)
  .subflow('filter://series-filter')
  .subflow('batch://members', splitChild)
  .subflow('batch://?size=1000', splitAggregateChild)
  .to('md://./chapters/filtered/series-split')

/**
 * `seriesSplit` is self-sufficient: the stats stage runs first so the splitter always finds the
 * book threshold, even when no earlier phase wrote `schema/stats.json`.
 */
export const seriesSplit = defineProcess([seriesStats, seriesSplitRun], {
  id: 'practical-filter-series-split',
})

export default defineProcess([cleanup, seriesStats, seriesSplitRun], { id: 'practical-filtering' })
