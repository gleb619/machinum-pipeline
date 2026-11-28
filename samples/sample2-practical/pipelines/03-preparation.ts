import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  annotate,
  atomicWriteFile,
  definePipeline,
  defineProcess,
  defineTool,
  getVariable,
  useCase,
  withItem,
} from '@mt/core'
import '@mt/filters'
import '@mt/waypoint'
import {
  type ChapterPart,
  VAR_CHAPTER_PARTS,
  VOCAB_MAX_NGRAM,
  VOCAB_MIN_WORD_LEN,
  VOCAB_TOP_K,
  collectProperNouns,
  createChapterPartSplitter,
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
  bookChapterSource,
  chaptersDirOf,
  chunksPlanDir,
  properNounSources,
  qualityChapterSource,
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
  .from('@book2')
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
  .from('@book2')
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
  .from('@book2')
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
  .from('@book2')
  .subflow('batch://', glossaryChild)

/** CPU-only: project `glossary.json` onto the chapters where each term occurs. */
const glossaryIndexChild = definePipeline({ id: 'practical-glossary-index-child' })
  .use(createGlossaryIndexTool({ chaptersDir: chaptersDirOf() }))
  .to('@chapters')

export const glossaryIndex = definePipeline({ id: 'practical-glossary-index' })
  .from('@en-chapters')
  .subflow('batch://', glossaryIndexChild)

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

/** Quality gate (CPU only): per-chapter signals aggregated into `schema/quality.json`. */
export const quality = annotate(
  definePipeline({ id: 'practical-quality' })
    .from(qualityChapterSource())
    .subflow('batch://members', qualityChild)
    .subflow('batch://', qualityAggregateChild)
    .to('@chapters'),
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
    .from(qualityChapterSource())
    .subflow('filter://gate/preprocess')
    .subflow('batch://members', preprocessChapterChild)
    .subflow('batch://', preprocessReportChild)
    .use(createEmitCleanChapter())
    .to('@chapters'),
  useCase('UC058', { name: 'Auto-fix chapter text issues' }),
)

let chunkPlanReset = false

/**
 * Persists this chapter's budget-sized parts for the translation phase:
 * `schema/chunks/chapter<N>.jsonl`, one envelope per part. The first invoke clears the plan
 * directory so a rerun never translates stale parts.
 */
const writeChunkPlan = defineTool<string, string>({
  name: 'write-chunk-plan',
  version: '1.0.0',
  description: 'Writes chapter parts to schema/chunks/chapter<N>.jsonl for the translation phase.',
  async invoke(env, ctx) {
    const chapterNum = Number(env.meta.chapterNum ?? 0)
    const parts = getVariable<ChapterPart[]>(env, VAR_CHAPTER_PARTS) ?? []
    if (chapterNum < 1 || parts.length === 0) {
      throw new Error(
        `write-chunk-plan: expected chapterNum >= 1 and parts, got chapterNum=${chapterNum} parts=${parts.length}`,
      )
    }
    if (!chunkPlanReset) {
      chunkPlanReset = true
      rmSync(chunksPlanDir(), { recursive: true, force: true })
    }
    mkdirSync(chunksPlanDir(), { recursive: true })
    const lines = parts
      .map((part) =>
        JSON.stringify({
          id: `chunk:${part.chapterNum}:${part.partIndex}`,
          item: part.text,
          meta: {
            chapterNum: part.chapterNum,
            partIndex: part.partIndex,
            partCount: part.partCount,
          },
        }),
      )
      .join('\n')
    const file = join(chunksPlanDir(), `chapter${chapterNum}.jsonl`)
    await atomicWriteFile(file, `${lines}\n`)
    ctx.run.logger.info(`[plan] chapter=${chapterNum} parts=${parts.length} file=${file}`)
    return withItem(env, env.item)
  },
})

/**
 * Chunk plan: split every chapter into budget-sized parts (`translate.budget.*` in mt.json,
 * env `MT_TRANSLATE_BUDGET_*` overrides) and persist them for the translation phase.
 * Translation reads `@chunks-plan` and never re-splits the book.
 */
export const planChunks = definePipeline({ id: 'practical-plan-chunks' })
  .from(bookChapterSource())
  .use(createChapterPartSplitter())
  .use(writeChunkPlan)
  .to('void://')

/** summary → NER → vocabulary → glossary → glossary-index → quality → preprocess → planChunks. */
export default defineProcess(
  [summary, ner, vocabulary, glossary, glossaryIndex, quality, preprocess, planChunks],
  {
    id: 'practical-preparation',
  },
)
  .config({ env: { MT_BATCH_SIZE: '100' } })
  .install(installSampleMock())
