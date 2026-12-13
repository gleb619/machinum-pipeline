import { annotate, definePipeline, defineProcess, useCase } from '@mt/core'
import '@mt/filters'
import '@mt/waypoint'
import {
  applyPreprocessRow,
  createChapterPartSplitter,
  createCollectChapterQuality,
  createGlossaryIndexTool,
  createPreprocessChapterTool,
  createSummaryWriter,
  createWritePreprocessReport,
  glossaryExtractor,
  statFreq,
  summaryWriter,
  writeEntities,
  writeGlossary,
  writeQuality,
  writeVocabulary,
} from '@mt/tools'
import { installSampleMock } from '../lib/mock-llm.js'

/**
 * Phase 2 — preparation: every artefact the translator needs, derived from the EN book.
 *
 * Stages read literal mt.json aliases: `@normalized` (canonical book from phase 01) or
 * `@prepared` (working copy). `filter://gate/preprocess` reads the preprocess branch from
 * `schema/quality.json` at run time. LLM tools resolve the backend at run time.
 */

/** `MT_SUMMARY_NOTES_COUNT=N` requests N strict JSON summary notes per chapter. */
const summaryNoteCount = Number.parseInt(process.env.MT_SUMMARY_NOTES_COUNT ?? '', 10)

/** Per-chapter summary: `chapters/schema/chapter<N>.summary.md`. */
const summaryChild = definePipeline({ id: 'practical-summary-child' })
  .use(
    Number.isInteger(summaryNoteCount) && summaryNoteCount > 0
      ? createSummaryWriter({ notesFormat: 'json', count: summaryNoteCount })
      : summaryWriter,
  )
  .to('@chapters')

export const summary = definePipeline({ id: 'practical-summary' })
  .from('@normalized')
  .subflow('batch://', summaryChild)

/** Book-wide entities in one auto-chunked pass: `schema/entities.json` + per-chapter files. */
const nerChild = definePipeline({ id: 'practical-ner-child' })
  .use(glossaryExtractor)
  .use(writeEntities)
  .to('@schema')

export const ner = definePipeline({ id: 'practical-ner' })
  .from('@normalized')
  .subflow('batch://', nerChild)

/** CPU-only 4/3/2/1-gram vocabulary: `schema/vocabulary.json`. */
const vocabularyChild = definePipeline({ id: 'practical-vocabulary-child' })
  .use(statFreq)
  .use(writeVocabulary)
  .to('@schema')

export const vocabulary = definePipeline({ id: 'practical-vocabulary' })
  .from('@normalized')
  .subflow('batch://', vocabularyChild)

/** Book-wide glossary with cross-chapter counts; hand edits in `glossary.json` survive a rerun. */
const glossaryChild = definePipeline({ id: 'practical-glossary-child' })
  .use(glossaryExtractor)
  .use(writeGlossary)
  .to('@chapters')

export const glossary = definePipeline({ id: 'practical-glossary' })
  .from('@normalized')
  .subflow('batch://', glossaryChild)

/**
 * CPU-only: project `glossary.json` onto the chapters where each term occurs. The tool
 * re-scans `chapters/normalized` from disk; `@normalized` keeps the envelope count honest.
 */
const glossaryIndexChild = definePipeline({ id: 'practical-glossary-index-child' })
  .use(createGlossaryIndexTool())
  .to('@chapters')

export const glossaryIndex = definePipeline({ id: 'practical-glossary-index' })
  .from('@normalized')
  .subflow('batch://', glossaryIndexChild)

/**
 * Proper-noun-aware pass over phase 01's `schema/quality-signals.json` sidecar: the collector
 * corrects the typo signal and merges the sidecar's length fields, the aggregate writes
 * `schema/quality.json`. Normalized chapters are read, never rewritten.
 */
const qualityChild = definePipeline({ id: 'practical-quality-child' }).use(
  createCollectChapterQuality({ previous: { signalsUri: '@schema' } }),
)

const qualityAggregateChild = definePipeline({ id: 'practical-quality-aggregate' }).use(
  writeQuality,
)

/**
 * Quality gate (CPU only): adds the proper-noun signal to the phase-01 rows, then aggregates
 * them into `schema/quality.json`.
 */
export const quality = annotate(
  definePipeline({ id: 'practical-quality' })
    .from('@normalized')
    .subflow('batch://members', qualityChild)
    .subflow('batch://', qualityAggregateChild)
    .to('@chapters'),
  useCase('UC057', { name: 'Collect chapter quality warnings' }),
)

/**
 * Preprocess (LLM, failed chapters only): writes corrected chapters into `@prepared`
 * (copy-on-write) plus `schema/preprocess-report.json`. The gate name is the only config:
 * `filter://gate/preprocess` resolves its artifact from `settings["gates.preprocess.*"]`.
 * The glossary pins load lazily, so a book with a `translate` verdict costs no model call.
 * `applyPreprocessRow` swaps each envelope item for the cleaned text; passing chapters are
 * copied verbatim, so the working copy always holds the whole book.
 */
const preprocessChapterChild = definePipeline({ id: 'practical-preprocess-chapter' }).use(
  createPreprocessChapterTool({ glossaryUri: '@chapters' }),
)

const preprocessReportChild = definePipeline({ id: 'practical-preprocess-report' })
  .use(createWritePreprocessReport())
  .to('@chapters')

export const preprocess = annotate(
  definePipeline({ id: 'practical-preprocess' })
    .from('@normalized')
    .subflow('filter://gate/preprocess')
    .subflow('batch://members', preprocessChapterChild)
    .subflow('batch://', preprocessReportChild)
    .use(applyPreprocessRow)
    .to('@prepared'),
  useCase('UC058', { name: 'Auto-fix chapter text issues' }),
)

/**
 * Seeds the working copy: a renumbered, byte-identical copy of `@normalized` into
 * `@prepared` through the pruning `@prepared-out` alias, before `preprocess` runs.
 */
export const seedPrepared = definePipeline({ id: 'practical-seed-prepared' })
  .from('@normalized')
  .to('@prepared-out')

/**
 * Fixates chunk boundaries for translation: splits each prepared chapter body into
 * budget-sized `---` parts. Existing separators are reused, so a rerun is byte-identical.
 */
export const fixate = definePipeline({ id: 'practical-fixate' })
  .from('@prepared')
  .use(createChapterPartSplitter())
  .to('@prepared')

/**
 * summary → NER → vocabulary → glossary → glossary-index → quality → seedPrepared →
 * preprocess → fixate.
 */
export default defineProcess(
  [summary, ner, vocabulary, glossary, glossaryIndex, quality, seedPrepared, preprocess, fixate],
  {
    id: 'practical-preparation',
  },
)
  .config({ env: { MT_BATCH_SIZE: '100' } })
  .install(installSampleMock())
