import { join } from 'node:path'
import { annotate, definePipeline, defineProcess, useCase, withItem } from '@mt/core'
import {
  GLOSSARY_INDEX_FILE,
  bookCompiler,
  chapterPairsLinter,
  chaptersToTitleInputs,
  createBatchTitleTranslator,
  createChapterBodyTranslator,
  createGlossaryTitleTranslator,
  createTitleTranslator,
  createTranslateOutputs,
  priorTermsEnabled,
  readGlossaryIndex,
  renderPriorTerms,
  sortChapters,
  tagWithGlossary,
  translateBlockLines,
  translateConcurrency,
  writeTitles,
} from '@mt/tools'
import '@mt/waypoint'
import { bookChapterSource, chaptersDirOf } from '../lib/config.js'
import { installSampleMock } from '../lib/mock-llm.js'

/**
 * Phase 3 — translation: titles → bodies → one assembled book. Backends are process-level
 * (`.install(mockLlm(...))` in `lib/mock-llm.ts`); nothing here knows about mocks.
 */

function positiveInt(raw: string | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER) {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback
}

/** Consecutive body lines per request; titles stay per-chapter. */
const blockLines = translateBlockLines()
const maxTokens = positiveInt(
  process.env.MT_TRANSLATE_MAX_TOKENS,
  blockLines > 1 ? 8192 : 2048,
  8192,
)

/** "Terms so far" context: empty without a glossary index or when `MT_PRIOR_TERMS=0`. */
const priorIndex = priorTermsEnabled()
  ? readGlossaryIndex(join(chaptersDirOf(), GLOSSARY_INDEX_FILE))
  : undefined
const priorTerms = (chapter: number): string =>
  priorIndex === undefined ? '' : renderPriorTerms(priorIndex, chapter)

/** Titles: chapter bodies → glossary-aware batches of five → `chapters/titles.json`. */
const titlesChild = definePipeline({ id: 'practical-translate-titles-child' })
  .use(chaptersToTitleInputs)
  .use(
    createTitleTranslator({
      translate: createGlossaryTitleTranslator({ chaptersDir: chaptersDirOf() }),
    }),
  )
  .use(writeTitles)
  .to('@chapters')

export const translateTitles = definePipeline({ id: 'practical-translate-titles' })
  .from('@book2-chapters')
  .subflow('batch://?size=5', titlesChild)

/** Bodies: tag terms, translate titles, translate blocks, lint parity, write `chapters/ru/`. */
const bodyTranslator = annotate(
  createChapterBodyTranslator({
    chaptersDir: chaptersDirOf(),
    concurrency: translateConcurrency(),
    blockLines,
    maxTokens,
    priorTerms,
  }),
  useCase('UC012', { name: 'Process items in parallel' }),
)

const chaptersChild = annotate(
  definePipeline({ id: 'practical-translate-chapters-child' })
    .use(tagWithGlossary(chaptersDirOf()))
    .use(chaptersToTitleInputs)
    .use(createBatchTitleTranslator({ chaptersDir: chaptersDirOf() }))
    .use(bodyTranslator)
    .use(chapterPairsLinter)
    .use(createTranslateOutputs({ chaptersDir: chaptersDirOf() }))
    .to('@chapters'),
  useCase('UC060', { name: 'Translate chapter paragraph-by-paragraph' }),
)

export const translateChapters = annotate(
  definePipeline({ id: 'practical-translate-chapters' })
    .from(bookChapterSource())
    .subflow('batch://?size=5', chaptersChild),
  useCase('UC013', { name: 'Batch items (Item[])' }),
)

/** Assemble: numeric chapter order + frontmatter/TOC → `chapters/book/book.md`. */
const assembleChild = definePipeline({ id: 'practical-assemble-child' })
  .use(sortChapters)
  .use(bookCompiler, (env) =>
    withItem(env, { title: 'The Quiet Frequency — Russian draft', chapters: env.item }),
  )
  .to('book://./chapters/book')

export const assemble = definePipeline({ id: 'practical-assemble' })
  .from('@ru-chapters')
  .subflow('batch://?size=1000', assembleChild)

export default defineProcess([translateTitles, translateChapters, assemble], {
  id: 'practical-translation',
}).install(installSampleMock())
