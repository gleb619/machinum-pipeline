import { definePipeline, defineProcess } from '@mt/core'
// Registers every builtin `filter://` implementation process-wide. The `mt` runtime registers them
// too; the explicit import keeps this module self-contained as a bare library import.
import '@mt/filters'
import '@mt/waypoint'
import { minChapterChars } from '../lib/config.js'

/**
 * Phase 1b — filtering example: the keep/drop side of the engine on the same book.
 * Deterministic and offline: no LLM calls.
 *
 * The canonical split + book-wide renumbering lives in `01-normalization.ts`; this module keeps
 * only the filter demos, so a reader can see `filter://` on its own.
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

/**
 * Keep only chapters longer than 1.5x the book average (`filter://series-filter`, the readable
 * alias of `filter://chapter-longer-than-avg?factor=1.5`) → `chapters/filtered/series/`. The
 * filter derives the average from the cleaned stream itself, so it needs no stats artefact.
 */
export const seriesFilter = definePipeline({ id: 'practical-filter-series' })
  .from('@book2')
  .subflow('filter://non-empty')
  .subflow(`filter://min-length/${MIN_CHAPTER_CHARS}`)
  .subflow('filter://series-filter')
  .to('md://./chapters/filtered/series')

export default defineProcess([cleanup, seriesFilter], { id: 'practical-filtering' })
