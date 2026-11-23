import { annotate, definePipeline, defineProcess, useCase } from '@mt/core'
import '@mt/filters'
import '@mt/waypoint'
import {
  VOCAB_MAX_NGRAM,
  VOCAB_MIN_WORD_LEN,
  VOCAB_TOP_K,
  collectProperNouns,
  createCollectChapterQuality,
  createEmitCleanChapter,
  createGlossaryExtractor,
  createGlossaryIndexTool,
  createPreprocessChapterTool,
  createSummaryTool,
  createWritePreprocessReport,
  createWriteQualityTool,
  defineStatFreq,
  writeEntities,
  writeGlossary,
  writeSummaries,
  writeVocabulary,
} from '@mt/tools'
import {
  chaptersDirOf,
  properNounSources,
  qualityChapterSource,
  qualityRootUri,
  qualitySourceUri,
  readRatioToMean,
} from '../lib/config.js'
import { installSampleMock } from '../lib/mock-llm.js'

/**
 * Phase 2 — preparation: every artefact the translator needs, derived from the EN book.
 * No backend is passed here: each LLM tool resolves the process backend at run time and the
 * process-level mock (or the picked real model) supplies the answers.
 */

/** Per-chapter summary: `chapters/schema/chapter<N>.summary.md`. */
const summaryChild = definePipeline({ id: 'practical-summary-child' })
  .use(createSummaryTool())
  .use(writeSummaries)
  .to('@chapters')

export const summary = definePipeline({ id: 'practical-summary' })
  .from('@book2-chapters')
  .subflow('batch://', summaryChild)

/** Book-wide entities in one auto-chunked pass: `schema/entities.json` + per-chapter files. */
const nerChild = definePipeline({ id: 'practical-ner-child' })
  .use(
    createGlossaryExtractor({
      chunkMode: 'auto',
      minCount: 2,
      relations: { enabled: false },
      enrich: { enabled: false },
    }),
  )
  .use(writeEntities)
  .to('@schema')

export const ner = definePipeline({ id: 'practical-ner' })
  .from('@book2-chapters')
  .subflow('batch://', nerChild)

/** CPU-only 4/3/2/1-gram vocabulary: `schema/vocabulary.json`. */
const vocabularyChild = definePipeline({ id: 'practical-vocabulary-child' })
  .use(
    defineStatFreq({
      maxNgram: VOCAB_MAX_NGRAM,
      minWordLen: VOCAB_MIN_WORD_LEN,
      topK: VOCAB_TOP_K,
    }),
  )
  .use(writeVocabulary)
  .to('@schema')

export const vocabulary = definePipeline({ id: 'practical-vocabulary' })
  .from('@book2-chapters')
  .subflow('batch://', vocabularyChild)

/** Book-wide glossary with cross-chapter counts; hand edits in `glossary.json` survive a rerun. */
const glossaryChild = definePipeline({ id: 'practical-glossary-child' })
  .use(
    createGlossaryExtractor({
      minCount: 2,
      relations: { enabled: false },
      enrich: { enabled: false },
    }),
  )
  .use(writeGlossary)
  .to('@chapters')

export const glossary = definePipeline({ id: 'practical-glossary' })
  .from('@book2-chapters')
  .subflow('batch://', glossaryChild)

/** CPU-only: project `glossary.json` onto the chapters where each term occurs. */
const glossaryIndexChild = definePipeline({ id: 'practical-glossary-index-child' })
  .use(createGlossaryIndexTool({ chaptersDir: chaptersDirOf() }))
  .to('@chapters')

export const glossaryIndex = definePipeline({ id: 'practical-glossary-index' })
  .from('@en-chapters')
  .subflow('batch://', glossaryIndexChild)

/**
 * Quality gate (CPU only): per-chapter signals aggregated into `schema/quality.json`.
 *
 * Both URIs are resolved once, when the pipeline is declared:
 *   QUALITY_SOURCE — `MT_QUALITY_BOOK`, else `chapter://./chapters/split` when the split stage
 *                    produced parts, else `chapter://../../books/book2`;
 *   QUALITY_ROOT   — `MT_QUALITY_ROOT`, else `@chapters` (`md://./chapters`).
 * Fixtures point both env vars at temp dirs; on a stock checkout the defaults apply.
 */
const QUALITY_SOURCE = qualityChapterSource()
const QUALITY_ROOT = qualityRootUri()

const collectChapterQuality = createCollectChapterQuality({
  names: () => collectProperNouns(properNounSources()),
})
const writeQuality = createWriteQualityTool({
  source: qualitySourceUri,
  ratioToMean: readRatioToMean,
})

const qualityChild = definePipeline({ id: 'practical-quality-child' }).use(collectChapterQuality)

const qualityAggregateChild = definePipeline({ id: 'practical-quality-aggregate' }).use(
  writeQuality,
)

export const quality = annotate(
  definePipeline({ id: 'practical-quality' })
    .from(QUALITY_SOURCE)
    .subflow('batch://members', qualityChild)
    .subflow('batch://', qualityAggregateChild)
    .to(QUALITY_ROOT),
  useCase('UC057', { name: 'Collect chapter quality warnings' }),
)

/**
 * Preprocess (LLM, failed chapters only): clean text → `chapters/clean/` plus
 * `schema/preprocess-report.json`. The gate name is all this module configures:
 * `filter://gate/preprocess` and the tools resolve the artifact from
 * `settings["gates.preprocess.*"]` / `MT_GATE_PREPROCESS_*` at run time. A `translate`
 * verdict is a lazy no-op (no model call, no file).
 */
const preprocessChapterChild = definePipeline({ id: 'practical-preprocess-chapter' }).use(
  createPreprocessChapterTool(),
)

const preprocessReportChild = definePipeline({ id: 'practical-preprocess-report' }).use(
  createWritePreprocessReport(),
)

export const preprocess = annotate(
  definePipeline({ id: 'practical-preprocess' })
    .from(QUALITY_SOURCE)
    .subflow('filter://gate/preprocess')
    .subflow('batch://members', preprocessChapterChild)
    .subflow('batch://', preprocessReportChild)
    .use(createEmitCleanChapter())
    .to(QUALITY_ROOT),
  useCase('UC058', { name: 'Auto-fix chapter text issues' }),
)

/** summary → NER → vocabulary → glossary → glossary-index → quality → preprocess. */
export default defineProcess(
  [summary, ner, vocabulary, glossary, glossaryIndex, quality, preprocess],
  {
    id: 'practical-preparation',
  },
)
  .config({ env: { MT_BATCH_SIZE: '100' } })
  .install(installSampleMock())
