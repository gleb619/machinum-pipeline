import {
  annotate,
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
  type PreprocessRow,
  VAR_PREPROCESS_ROW,
  VOCAB_MAX_NGRAM,
  VOCAB_MIN_WORD_LEN,
  VOCAB_TOP_K,
  collectProperNouns,
  createChapterPartSplitter,
  createCollectChapterQuality,
  createGlossaryExtractor,
  createGlossaryIndexTool,
  createPreprocessChapterTool,
  createSummaryTool,
  createWritePreprocessReport,
  createWriteQualityTool,
  defineStatFreq,
  writeChapterQualityFrontmatter,
  writeEntities,
  writeGlossary,
  writeSummaries,
  writeVocabulary,
} from '@mt/tools'
import { expandUri, properNounSources, readPreprocessGlossary } from '../lib/config.js'
import { installSampleMock } from '../lib/mock-llm.js'

/**
 * Phase 2 — preparation: every artefact the translator needs, derived from the EN book.
 *
 * Each stage reads a literal `mt.json` alias: `@normalized` (the canonical renumbered md book
 * written by phase 01) or `@prepared` (this phase's working copy). No stage picks its source
 * from a side artefact: the translate/preprocess branch is data that `filter://gate/preprocess`
 * reads from `schema/quality.json` at run time. `@normalized` is only written by the `quality`
 * stage (`per1kTypos` frontmatter append); `seedPrepared` copies it into `@prepared` and every
 * later write lands in the working copy (copy-on-write).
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
 * `createGlossaryIndexTool` never reads the stream item — it re-scans
 * `chapters/normalized` from disk (`packages/tools/src/normalization/glossary-index.ts`), so
 * the chapter numbers in `glossary-index.json` are the canonical numbering whichever alias
 * feeds the pipe; `@normalized` keeps the envelope count honest.
 */
const glossaryIndexChild = definePipeline({ id: 'practical-glossary-index-child' })
  .use(createGlossaryIndexTool({ chaptersUri: '@chapters' }))
  .to('@chapters')

export const glossaryIndex = definePipeline({ id: 'practical-glossary-index' })
  .from('@normalized')
  .subflow('batch://', glossaryIndexChild)

const collectChapterQuality = createCollectChapterQuality({
  names: () => collectProperNouns(properNounSources()),
})
/** Provenance recorded in `schema/quality.json`: the resolved URI behind the `@normalized` alias. */
const normalizedSource = (): string => expandUri('@normalized')
const writeQuality = createWriteQualityTool({
  source: normalizedSource,
  chaptersSubdir: 'normalized',
})

/**
 * The proper-noun-aware pass over phase 01's `quality:` frontmatter. `collectChapterQuality`
 * corrects the typo signal with names from NER/glossary; the writer merges the row back into
 * the same frontmatter block, and the aggregate reads every signal from there.
 */
const qualityChild = definePipeline({ id: 'practical-quality-child' })
  .use(collectChapterQuality)
  .use(writeChapterQualityFrontmatter)

const qualityAggregateChild = definePipeline({ id: 'practical-quality-aggregate' }).use(
  writeQuality,
)

/**
 * Quality gate (CPU only): appends the proper-noun signal to the normalized chapter
 * frontmatter, then aggregates those md fields into `schema/quality.json`. `stats.json` is
 * neither read nor required here.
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
 * Preprocess (LLM, failed chapters only): writes the corrected chapters into `@prepared`
 * (copy-on-write, `@normalized` is never modified) plus `schema/preprocess-report.json`.
 * The gate name is all this module configures: `filter://gate/preprocess` and the tools
 * resolve the artifact from `settings["gates.preprocess.*"]` / `MT_GATE_PREPROCESS_*` at run
 * time. A `translate` verdict is a lazy no-op (no model call, no file): the filter drops the
 * whole stream before the first batch, so the target opens but writes nothing. The glossary
 * arrives as a lazy thunk, so the merged typo/gender prompt gets each chapter's pinned
 * characters without ever being read for a book that needs no work.
 *
 * The report child is a sink (`.to('@chapters')`), so its `preprocess-report.json` intent is
 * written there and the parent stream keeps the per-chapter rows. `applyPreprocessRow` then
 * swaps each envelope item for the cleaned text and the chapter target writes it into
 * `@prepared` by number. Passing chapters are copied verbatim, so the working copy always
 * holds the whole book once the gate is active.
 */
const preprocessChapterChild = definePipeline({ id: 'practical-preprocess-chapter' }).use(
  createPreprocessChapterTool({ glossary: readPreprocessGlossary }),
)

const preprocessReportChild = definePipeline({ id: 'practical-preprocess-report' })
  .use(createWritePreprocessReport())
  .to('@chapters')

/** Per-chapter stage: replace the envelope item with the cleaned text of its preprocess row. */
const applyPreprocessRow = defineTool<string, string>({
  name: 'apply-preprocess-row',
  version: '1.0.0',
  description: 'Replaces the chapter item with the cleaned text of its preprocess row.',
  async invoke(env) {
    const row = getVariable<PreprocessRow>(env, VAR_PREPROCESS_ROW)
    return row ? withItem(env, row.text) : env
  },
})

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
 * Seeds the working copy: a byte-identical, renumbered copy of the canonical book into
 * `@prepared` through the pruning alias `@prepared-out`. It runs before `preprocess` so a
 * `translate` verdict (preprocess is a lazy no-op) still leaves every chapter for `fixate`,
 * and so a narrowed `MT_ONLY_CHAPTERS` rerun cannot leave stale prepared chapters behind.
 */
export const seedPrepared = definePipeline({ id: 'practical-seed-prepared' })
  .from('@normalized')
  .to('@prepared-out')

/**
 * Fixates the chunk boundaries of every prepared chapter for the translation phase: the
 * chapter markdown goes out unchanged except that its body is split into budget-sized parts
 * joined by `---` separator lines (`translate.budget.*` in mt.json, env
 * `MT_TRANSLATE_BUDGET_*` overrides). One deterministic pass reads and writes the same flat
 * `chapters/prepared/chapter<N>.md` layout (neither source nor target carries a language, so
 * no subdir is added). Existing separators are reused, so a rerun is byte-identical and the
 * plan lives in the chapter markdown itself — there is no sidecar index. Translation reads
 * `@prepared-chunks` and never re-splits or preprocesses the book.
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
