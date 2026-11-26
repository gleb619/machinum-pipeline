import { annotate, definePipeline, defineProcess, useCase, withItem } from '@mt/core'
import {
  bookCompiler,
  chapterPairsLinter,
  chaptersToTitleInputs,
  createBatchTitleTranslator,
  createChapterBodyTranslator,
  createGlossaryTitleTranslator,
  createTitleTranslator,
  createTranslateOutputs,
  sortChapters,
  tagWithGlossary,
  writeTitles,
} from '@mt/tools'
import '@mt/waypoint'
import { bookChapterSource, chaptersDirOf } from '../lib/config.js'
import { installSampleMock } from '../lib/mock-llm.js'

/**
 * Phase 3 — translation: titles → bodies → one assembled book. Backends are process-level
 * (`.install(mockLlm(...))` in `lib/mock-llm.ts`); nothing here knows about mocks.
 */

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
  .from('@book2')
  .subflow('batch://?size=5', titlesChild)

/** Bodies: tag terms, translate titles, translate blocks, lint parity, write `chapters/ru/`. */
const bodyTranslator = annotate(
  createChapterBodyTranslator({ chaptersDir: chaptersDirOf(), priorTerms: true }),
  useCase('UC012', { name: 'Process items in parallel' }),
)

const chaptersChild = annotate(
  definePipeline({ id: 'practical-translate-chapters-child' })
    .use(tagWithGlossary(chaptersDirOf()))
    .use(chaptersToTitleInputs)
    // RU titles come from the translateTitles stage (`chapters/titles.json`) when present; only
    // titles it does not cover are translated here.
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
    withItem(env, {
      title: 'The Quiet Frequency — Russian draft',
      // `sortChapters` hands the package on as a list of chapter markdown strings.
      chapters: Array.isArray(env.item) ? env.item : [],
    }),
  )
  .to('book://./chapters/book')

export const assemble = definePipeline({ id: 'practical-assemble' })
  .from('@ru-chapters')
  .subflow('batch://?size=1000', assembleChild)

export default defineProcess([translateTitles, translateChapters, assemble], {
  id: 'practical-translation',
}).install(installSampleMock())
