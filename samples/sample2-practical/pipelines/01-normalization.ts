import { annotate, definePipeline, defineProcess, useCase } from '@mt/core'
import '@mt/filters'
import {
  collectChapterStats,
  createCollectChapterQuality,
  createSplitChapterTool,
  tokenCounterBatchCached,
  wordCounter,
  writeChapterQualityFrontmatter,
  writeSplitOutputs,
  writeStats,
} from '@mt/tools'
import '@mt/waypoint'

/**
 * Phase 1 — normalization: raw book → one canonical, renumbered md book. CPU only, no LLM.
 *
 *   books/book2 → stats → split/renumber → chapters/normalized/ (+ `quality:` frontmatter)
 *
 * Every stage reads `@book2` through the same junk filters (`non-empty`, `chapter-min-length`),
 * so no separate cleaning pass is needed. The length threshold resolves declaratively
 * before the first decision: env `MT_MIN_CHAPTER_CHARS` → mt.json `filter.minChapterChars` →
 * the core default. `chapters/normalized/` always holds the full book (an identity copy when
 * nothing is oversized); `@normalized` is the single source later phases read, including the
 * glossary index and the title pipelines. Preparation keeps its working copy in
 * `chapters/prepared/` (`@prepared`), seeded from `@normalized` and never writing it back.
 */

/** Measure every clean chapter (words, tokens, body length) → `schema/stats.json`. */
const statsChild = definePipeline({ id: 'practical-stats-child' })
  .use(wordCounter)
  .use(tokenCounterBatchCached)
  .use(collectChapterStats)

const statsAggregateChild = definePipeline({ id: 'practical-stats-aggregate' }).use(writeStats)

export const stats = definePipeline({ id: 'practical-stats' })
  .from('@book2')
  .subflow('filter://non-empty')
  .subflow('filter://chapter-min-length')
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
    .subflow('filter://chapter-min-length')
    .subflow('batch://members', splitChild)
    .subflow('batch://', splitAggregateChild)
    .to('@chapters'),
  useCase('UC056', { name: 'Split large chapters by token count' }),
)

/**
 * CPU-only quality signals that need nothing but the book: length, the ratio to the book mean
 * from the stats artefact under `@schema`, and the offline signals of
 * `createCollectChapterQuality` (without names — phase 03 later corrects the typo signal
 * against the NER/glossary corpus). The ratio source resolves through mt.json `uris` at the
 * first chapter and caches the mean per run context. The result is stored in each
 * normalized chapter's `quality:` frontmatter.
 */
export const quality = definePipeline({ id: 'practical-quality-signals' })
  .from('@normalized')
  .use(
    createCollectChapterQuality({
      length: true,
      typos: false,
      ratioToMean: { statsUri: '@schema' },
    }),
  )
  .use(writeChapterQualityFrontmatter)
  .to('@normalized')

export default defineProcess([stats, split, quality], {
  id: 'practical-normalization',
}).config({ env: { MT_BATCH_SIZE: '100' } })
