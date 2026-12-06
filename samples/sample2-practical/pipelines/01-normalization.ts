import { annotate, definePipeline, defineProcess, useCase } from '@mt/core'
import '@mt/filters'
import {
  collectChapterStats,
  createCollectChapterQuality,
  createSplitChapterTool,
  tokenCounterBatchCached,
  wordCounter,
  writeChapterQualitySignals,
  writeSplitOutputs,
  writeStats,
} from '@mt/tools'
import '@mt/waypoint'

/**
 * Phase 1 — normalization: raw book → one canonical, renumbered md book. CPU only, no LLM.
 *
 *   books/book2 → stats → split/renumber → chapters/normalized/ → quality signals sidecar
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
 * first chapter and caches the mean per run context. The rows go to the
 * `schema/quality-signals.json` sidecar; `chapters/normalized/` stays a byte-stable copy of the
 * renumbered source.
 */
const qualitySignalsChild = definePipeline({ id: 'practical-quality-signals-child' }).use(
  createCollectChapterQuality({
    length: true,
    typos: false,
    ratioToMean: { statsUri: '@schema' },
  }),
)

const qualitySignalsAggregateChild = definePipeline({
  id: 'practical-quality-signals-aggregate',
}).use(writeChapterQualitySignals)

export const quality = definePipeline({ id: 'practical-quality-signals' })
  .from('@normalized')
  .subflow('batch://members', qualitySignalsChild)
  .subflow('batch://', qualitySignalsAggregateChild)
  .to('@schema')

/**
 * Filtering examples — the keep/drop side of the engine on the same book. Deterministic and
 * offline: no LLM calls. These are extra named exports, not members of the default process, so
 * `runner:normalization` never writes `chapters/filtered/`.
 */

/**
 * Drop blank chapters, then chapters below the resolved minimum length, then anything without
 * a positive chapter number. `filter://chapter-min-length` resolves env
 * `MT_MIN_CHAPTER_CHARS`, then mt.json `filter.minChapterChars`, then the core default before
 * its first decision. The inline `.filter()` shows the registry-free form for a one-off guard.
 */
export const cleanup = definePipeline({ id: 'practical-filter-cleanup' })
  .from('@book2')
  .subflow('filter://non-empty')
  .subflow('filter://chapter-min-length')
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
  .subflow('filter://chapter-min-length')
  .subflow('filter://series-filter')
  .to('md://./chapters/filtered/series')

export default defineProcess([stats, split, quality], {
  id: 'practical-normalization',
}).config({ env: { MT_BATCH_SIZE: '100' } })
