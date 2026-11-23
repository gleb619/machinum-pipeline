import { join } from 'node:path'
import { annotate, definePipeline, defineProcess, log, useCase } from '@mt/core'
import '@mt/filters'
import { createGlossaryExtractor, createSummaryTool, defineStatFreq } from '@mt/tools'
import '@mt/waypoint'
import {
  type PreprocessPlan,
  VOCAB_MAX_NGRAM,
  VOCAB_MIN_WORD_LEN,
  VOCAB_TOP_K,
  collectProperNouns,
  createCollectChapterQuality,
  createEmitCleanChapter,
  createGlossaryIndexTool,
  createPreprocessChapterTool,
  createWritePreprocessReport,
  createWriteQualityTool,
  writeEntities,
  writeGlossary,
  writeSummaries,
  writeVocabulary,
} from '@mt/tools'
import {
  chaptersDirOf,
  forcedBranch,
  properNounSources,
  qualityChapterSource,
  qualityRootPath,
  qualityRootUri,
  qualitySourceUri,
  readRatioToMean,
} from '../lib/config.js'
import { installSampleMock } from '../lib/mock-llm.js'
import { SKIP_LOG, readPreprocessPlan } from '../lib/preprocess.js'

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
  .subflow('batch://?size=1000', glossaryIndexChild)

/** Quality gate (CPU only): per-chapter signals aggregated into `schema/quality.json`. */
let qualityNamesCache: ReadonlySet<string> | undefined
function qualityNames(): ReadonlySet<string> {
  qualityNamesCache ??= collectProperNouns(properNounSources())
  return qualityNamesCache
}

const collectChapterQuality = createCollectChapterQuality({ names: qualityNames })
const writeQuality = createWriteQualityTool({
  source: () => qualitySourceUri(),
  ratioToMean: () => readRatioToMean(),
})

const qualityChild = definePipeline({ id: 'practical-quality-child' }).use(collectChapterQuality)

const qualityAggregateChild = definePipeline({ id: 'practical-quality-aggregate' }).use(
  writeQuality,
)

export const quality = annotate(
  definePipeline({ id: 'practical-quality' })
    .from(qualityChapterSource())
    .subflow('batch://members', qualityChild)
    .subflow('batch://', qualityAggregateChild)
    .to(qualityRootUri()),
  useCase('UC057', { name: 'Collect chapter quality warnings' }),
)

/**
 * Preprocess (LLM, failed chapters only): clean text → `chapters/clean/` plus
 * `schema/preprocess-report.json`. A `translate` verdict is a lazy no-op (no model call).
 */
let preprocessPlanCache: PreprocessPlan | undefined
function preprocessPlan(): PreprocessPlan {
  preprocessPlanCache ??= readPreprocessPlan()
  return preprocessPlanCache
}

/**
 * The whole stage keeps or drops the stream before any batch/tool work: the builtin
 * `filter://preprocess-needed` reads the quality artifact once and drops everything unless
 * the verdict is `preprocess` (or `force=true`, mirroring `MT_FORCE_BRANCH=preprocess`).
 * The plan is read lazily by the filter, so a combined phase sees the gate that ran earlier.
 */
const preprocessGate = `filter://preprocess-needed?plan=${encodeURIComponent(
  join(qualityRootPath(), 'schema', 'quality.json'),
)}${forcedBranch() === 'preprocess' ? '&force=true' : ''}`

/** Observes the same gate decision for the one skip log line (`tap` keeps, the filter drops). */
let preprocessSkipLogged = false
function logPreprocessSkip(): void {
  if (!preprocessPlan().skip || preprocessSkipLogged) return
  preprocessSkipLogged = true
  log.info(SKIP_LOG)
}

const preprocessChapterChild = definePipeline({ id: 'practical-preprocess-chapter' }).use(
  createPreprocessChapterTool({ plan: preprocessPlan }),
)

const preprocessReportChild = definePipeline({ id: 'practical-preprocess-report' }).use(
  createWritePreprocessReport(preprocessPlan),
)

export const preprocess = annotate(
  definePipeline({ id: 'practical-preprocess' })
    .from(qualityChapterSource())
    .tap(logPreprocessSkip)
    .subflow(preprocessGate)
    .subflow('batch://members', preprocessChapterChild)
    .subflow('batch://', preprocessReportChild)
    .use(createEmitCleanChapter())
    .to(qualityRootUri()),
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
