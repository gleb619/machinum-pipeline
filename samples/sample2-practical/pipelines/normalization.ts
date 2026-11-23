import { annotate, definePipeline, defineProcess, useCase } from '@mt/core'
import {
  chapterIndexer,
  collectChapterStats,
  createSplitChapterTool,
  tokenCounterBatchCached,
  wordCounter,
  writeSplitOutputs,
  writeStats,
} from '@mt/tools'
import '@mt/waypoint'
import { chapterDocs, splitRootUri, splitSourceUri, statsPath } from '../lib/config.js'

/**
 * Phase 1 — normalization: raw book → stable numbered chapters. CPU only, no LLM.
 *
 *   books/book2 → extractEn → stats → split
 */

/** Extract `# Chapter N` documents into `chapters/en/chapter<N>.md`. */
export const extractEn = definePipeline({ id: 'practical-extract-en' })
  .from('@book2')
  .flatMap(async (markdown) => chapterDocs(markdown))
  .use(chapterIndexer)
  .to('@en')

/** Measure every chapter (words, tokens, body length) → `schema/stats.json`. */
const statsChild = definePipeline({ id: 'practical-stats-child' })
  .from('batch://members')
  .use(chapterIndexer)
  .use(wordCounter)
  .use(tokenCounterBatchCached)
  .use(collectChapterStats)
  .to('batch://return')

const statsAggregateChild = definePipeline({ id: 'practical-stats-aggregate' })
  .use(writeStats)
  .to('batch://return')

export const stats = definePipeline({ id: 'practical-stats' })
  .from('@book2')
  .flatMap(async (markdown) => chapterDocs(markdown))
  .subflow('batch://', statsChild)
  .subflow('batch://', statsAggregateChild)
  .to('@schema')

/** Split oversized chapters and assign stable book-wide ids → `schema/chapter-map.json`. */
const splitChapter = createSplitChapterTool({ statsPath })

const splitChild = definePipeline({ id: 'practical-split-child' })
  .from('batch://members')
  .use(chapterIndexer)
  .use(splitChapter)
  .to('batch://return')

const splitAggregateChild = definePipeline({ id: 'practical-split-aggregate' })
  .use(writeSplitOutputs)
  .to('batch://return')

export const split = annotate(
  definePipeline({ id: 'practical-split' })
    .from(splitSourceUri())
    .flatMap(async (markdown) => chapterDocs(markdown))
    .subflow('batch://', splitChild)
    .subflow('batch://', splitAggregateChild)
    .to(splitRootUri()),
  useCase('UC056', { name: 'Split large chapters by token count' }),
)

export default defineProcess([extractEn, stats, split], { id: 'practical-normalization' }).config({
  env: { MT_BATCH_SIZE: '100' },
})
