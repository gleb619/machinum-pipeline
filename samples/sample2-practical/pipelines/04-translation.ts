import { annotate, definePipeline, defineProcess, itemOf, useCase, withItem } from '@mt/core'
import {
  bookCompiler,
  chapterPairsLinter,
  chaptersToTitleInputs,
  createBatchTitleTranslator,
  createChapterBodyTranslator,
  createPasteChapterTitle,
  createRuTitleFromChapterDoc,
  createTranslateOutputs,
  sortChapters,
  tagWithGlossary,
  titlesToPasteInputs,
} from '@mt/tools'
import '@mt/waypoint'
import { installSampleMock } from '../lib/mock-llm.js'

/**
 * Phase 4 — translation, fixated-chunk flow (docs/plans/translation-slots-chunks.md).
 *
 * Bodies: preparation seeds `chapters/prepared/` from the canonical book, preprocess repairs
 * the chapters the gate failed in place (copy-on-write), and the single `fixate` pass writes
 * every prepared chapter's budget-sized parts separated by `---`. `translateChunks` reads
 * `@prepared-chunks`, so each envelope is exactly one fixated part (`meta.chapterNum`,
 * `meta.partIndex`, `meta.partCount`); it tags terms, loads the context slots per chapter,
 * translates part by part, lints parity and assembles the parts with a blank line. It never
 * splits or otherwise preprocesses the book. Titles: a separate `batch://?size=5` pipe
 * translates the chapter titles and pastes them into the ru chapter files (frontmatter/heading)
 * — no `titles.json` anymore. Backends are process-level (`.install(mockLlm(...))` in
 * `lib/mock-llm.ts`); nothing here knows about mocks.
 */

/** Titles: canonical chapters → one xml batch request per five chapters → paste into the ru docs. */
const titlesChild = definePipeline({ id: 'practical-translate-titles-child' })
  .use(chaptersToTitleInputs)
  .use(createBatchTitleTranslator({ chaptersUri: '@chapters', reuseTitles: false }))
  .use(titlesToPasteInputs)
  .use(createPasteChapterTitle({ chaptersUri: '@chapters' }))

export const translateTitles = definePipeline({ id: 'practical-translate-titles' })
  .from('@normalized')
  .subflow('batch://?size=5', titlesChild)

/**
 * Bodies: read the fixated parts from `@prepared-chunks`, tag terms, load the context slots per
 * chapter, translate part by part, lint parity, assemble the parts and write `chapters/ru/`.
 */
const bodyTranslator = annotate(
  createChapterBodyTranslator({ chaptersUri: '@chapters', priorTerms: true }),
  useCase('UC012', { name: 'Process items in parallel' }),
)

export const translateChunks = annotate(
  definePipeline({ id: 'practical-translate-chunks' })
    .from('@prepared-chunks')
    .use(createRuTitleFromChapterDoc({ chaptersUri: '@chapters' }))
    .use(tagWithGlossary({ chaptersUri: '@chapters' }))
    .use(bodyTranslator)
    .use(chapterPairsLinter)
    .use(createTranslateOutputs({ chaptersUri: '@chapters', titles: false, partSeparator: '\n\n' }))
    .to('@chapters'),
  useCase('UC060', { name: 'Translate chapter paragraph-by-paragraph' }),
)

/** Assemble: numeric chapter order + frontmatter/TOC → `chapters/book/book.md`. */
const assembleChild = definePipeline({ id: 'practical-assemble-child' })
  .use(sortChapters)
  .use(bookCompiler, (env) => {
    const payload = itemOf(env)
    return withItem(env, {
      title: 'The Quiet Frequency — Russian draft',
      // `sortChapters` hands the package on as a list of chapter markdown strings.
      chapters: Array.isArray(payload) ? payload : [],
    })
  })
  .to('book://./chapters/book')

export const assemble = definePipeline({ id: 'practical-assemble' })
  .from('@ru-chapters')
  .subflow('batch://?size=1000', assembleChild)

export default defineProcess([translateChunks, translateTitles, assemble], {
  id: 'practical-translation',
}).install(installSampleMock())
