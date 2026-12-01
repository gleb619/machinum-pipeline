import { annotate, definePipeline, defineProcess, useCase } from '@mt/core'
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
 * Phase 1 — normalization: raw book → one canonical, renumbered md book. CPU only, no LLM.
 *
 *   books/book2 → stats → split/renumber → chapters/normalized/
 *
 * Every stage reads `@book2` through the same junk filters (`non-empty`, `min-length`,
 * numbered chapter), so no separate cleaning pass is needed. `chapters/normalized/` always
 * holds the full book (an identity copy when nothing is oversized); `@normalized` is the single
 * source later phases read, including the glossary index and the title pipelines. Preparation
 * keeps its working copy in `chapters/prepared/` (`@prepared`), seeded from `@normalized` and
 * never writing it back.
 */

/** Junk threshold, resolved once at module load so a bad value fails fast. */
const MIN_CHAPTER_CHARS = minChapterChars()

/** Measure every clean chapter (words, tokens, body length) → `schema/stats.json`. */
const statsChild = definePipeline({ id: 'practical-stats-child' })
  .use(wordCounter)
  .use(tokenCounterBatchCached)
  .use(collectChapterStats)

const statsAggregateChild = definePipeline({ id: 'practical-stats-aggregate' }).use(writeStats)

export const stats = definePipeline({ id: 'practical-stats' })
  .from('@book2')
  .subflow('filter://non-empty')
  .subflow(`filter://min-length/${MIN_CHAPTER_CHARS}`)
  .subflow('batch://members', statsChild)
  .subflow('batch://', statsAggregateChild)
  .to('@schema')

/**
 * Split the chapters above the stats threshold, renumber the whole book 1..N and write every
 * chapter (split parts included) to `chapters/normalized/`, exposed as `@normalized`.
 */
const splitChild = definePipeline({ id: 'practical-split-child' }).use(createSplitChapterTool())

const splitAggregateChild = definePipeline({ id: 'practical-split-aggregate' }).use(
  writeSplitOutputs,
)

export const split = annotate(
  definePipeline({ id: 'practical-split' })
    .from('@book2')
    .subflow('filter://non-empty')
    .subflow(`filter://min-length/${MIN_CHAPTER_CHARS}`)
    .subflow('batch://members', splitChild)
    .subflow('batch://', splitAggregateChild)
    .to('@chapters'),
  useCase('UC056', { name: 'Split large chapters by token count' }),
)

export default defineProcess([stats, split], {
  id: 'practical-normalization',
}).config({ env: { MT_BATCH_SIZE: '100' } })
