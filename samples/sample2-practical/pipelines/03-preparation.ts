import { annotate, definePipeline, defineProcess, useCase } from '@mt/core'
import '@mt/filters'
import '@mt/waypoint'
import {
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
  expandUri,
  properNounSources,
  readPreprocessGlossary,
  readRatioToMean,
} from '../lib/config.js'
import { installSampleMock } from '../lib/mock-llm.js'

/**
 * Phase 2 — preparation: every artefact the translator needs, derived from the EN book.
 *
 * Each stage reads a literal `mt.json` alias: `@normalized` (the canonical renumbered md book
 * written by phase 01), `@clean` (this phase's preprocess output) or `@en-chapters`. No stage
 * picks its source from a side artefact: the translate/preprocess branch is data that
 * `filter://gate/preprocess` reads from `schema/quality.json` at run time.
 *
 * No backend is passed here: each LLM tool resolves the process backend at run time and the
 * process-level mock (or the picked real model) supplies the answers.
 */

/** Per-chapter summary: `chapters/schema/chapter<N>.summary.md`. */
const summaryChild = definePipeline({ id: 'practical-summary-child' })
  .use(createSummaryTool())
  .use(writeSummaries)
  .to('@chapters')

export const summary = definePipeline({ id: 'practical-summary' })
  .from('@normalized')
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
  .from('@normalized')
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
  .from('@normalized')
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
  .from('@normalized')
  .subflow('batch://', glossaryChild)

/**
 * CPU-only: project `glossary.json` onto the chapters where each term occurs.
 *
 * Deliberately left on `@en-chapters`: `createGlossaryIndexTool` never reads the stream item —
 * it re-scans `chapters/en` from disk (`packages/tools/src/normalization/glossary-index.ts`), so
 * the chapter numbers in `glossary-index.json` come from that directory whichever alias feeds
 * the pipe. Pointing `.from()` at `@normalized` would change only the envelope count and hide the
 * coupling; moving the index itself onto the normalized numbering is a `@mt/tools` change.
 */
const glossaryIndexChild = definePipeline({ id: 'practical-glossary-index-child' })
  .use(createGlossaryIndexTool({ chaptersUri: '@chapters' }))
  .to('@chapters')

export const glossaryIndex = definePipeline({ id: 'practical-glossary-index' })
  .from('@en-chapters')
  .subflow('batch://', glossaryIndexChild)

const collectChapterQuality = createCollectChapterQuality({
  names: () => collectProperNouns(properNounSources()),
})
/** Provenance recorded in `schema/quality.json`: the resolved URI behind the `@normalized` alias. */
const normalizedSource = (): string => expandUri('@normalized')
const writeQuality = createWriteQualityTool({
  source: normalizedSource,
  ratioToMean: readRatioToMean,
})

const qualityChild = definePipeline({ id: 'practical-quality-child' }).use(collectChapterQuality)

const qualityAggregateChild = definePipeline({ id: 'practical-quality-aggregate' }).use(
  writeQuality,
)

/** Quality gate (CPU only): per-chapter signals aggregated into `schema/quality.json`. */
export const quality = annotate(
  definePipeline({ id: 'practical-quality' })
    .from('@normalized')
    .subflow('batch://members', qualityChild)
    .subflow('batch://', qualityAggregateChild)
    .to('@chapters'),
  useCase('UC057', { name: 'Collect chapter quality warnings' }),
)

/**
 * Preprocess (LLM, failed chapters only): clean text → `chapters/clean/` (`@clean`) plus
 * `schema/preprocess-report.json`. The gate name is all this module configures:
 * `filter://gate/preprocess` and the tools resolve the artifact from
 * `settings["gates.preprocess.*"]` / `MT_GATE_PREPROCESS_*` at run time. A `translate`
 * verdict is a lazy no-op (no model call, no file). The glossary arrives as a lazy thunk, so
 * the merged typo/gender prompt gets each chapter's pinned characters without ever being read
 * for a book that needs no work.
 */
const preprocessChapterChild = definePipeline({ id: 'practical-preprocess-chapter' }).use(
  createPreprocessChapterTool({ glossary: readPreprocessGlossary }),
)

const preprocessReportChild = definePipeline({ id: 'practical-preprocess-report' }).use(
  createWritePreprocessReport(),
)

export const preprocess = annotate(
  definePipeline({ id: 'practical-preprocess' })
    .from('@normalized')
    .subflow('filter://gate/preprocess')
    .subflow('batch://members', preprocessChapterChild)
    .subflow('batch://', preprocessReportChild)
    .use(createEmitCleanChapter())
    .to('@chapters'),
  useCase('UC058', { name: 'Auto-fix chapter text issues' }),
)

/**
 * Fixates the chunk boundaries of every chapter for the translation phase: the chapter
 * markdown goes out unchanged except that its body is split into budget-sized parts joined by
 * `---` separator lines (`translate.budget.*` in mt.json, env `MT_TRANSLATE_BUDGET_*`
 * overrides). Existing separators are reused, so a rerun is byte-identical and the plan lives
 * in `chapters/prepared/` — there is no sidecar index. Translation reads `@prepared-chunks`
 * and never re-splits or preprocesses the book.
 *
 * Two deterministic passes, always in this order, both writing the same flat
 * `chapters/prepared/chapter<N>.md` layout (neither source carries a language, so the target
 * never adds a subdir):
 *   1. `fixateBase` — the whole canonical book into `@prepared-out` (`?prune=true`, so a
 *      narrowed rerun leaves no stale chapter behind).
 *   2. `fixateClean` — the preprocess output over the same directory. It must use the
 *      **non-pruning** `@prepared` alias: `?prune=true` wipes every chapter when the target
 *      opens, which would delete the whole book `fixateBase` just wrote and leave only the
 *      chapters the gate failed. It overwrites a chapter by its number and keeps the rest.
 *      On a `translate` verdict `@clean` holds nothing, so this pass is a fast no-op.
 */
export const fixateBase = definePipeline({ id: 'practical-fixate-base' })
  .from('@normalized')
  .use(createChapterPartSplitter())
  .to('@prepared-out')

export const fixateClean = definePipeline({ id: 'practical-fixate-clean' })
  .from('@clean')
  .use(createChapterPartSplitter())
  .to('@prepared')

/**
 * summary → NER → vocabulary → glossary → glossary-index → quality → preprocess →
 * fixateBase → fixateClean.
 */
export default defineProcess(
  [summary, ner, vocabulary, glossary, glossaryIndex, quality, preprocess, fixateBase, fixateClean],
  {
    id: 'practical-preparation',
  },
)
  .config({ env: { MT_BATCH_SIZE: '100' } })
  .install(installSampleMock())
