import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  annotate,
  definePipeline,
  defineProcess,
  defineTool,
  getVariable,
  useCase,
  withItem,
} from '@mt/core'
import {
  bookCompiler,
  chapterNumberOf,
  chapterPairsLinter,
  chaptersToTitleInputs,
  createBatchTitleTranslator,
  createChapterBodyTranslator,
  createPasteChapterTitle,
  createTranslateOutputs,
  readChapterDoc,
  sortChapters,
  tagWithGlossary,
  titleOf,
} from '@mt/tools'
import type { PasteChapterTitleInput } from '@mt/tools'
import '@mt/waypoint'
import { chaptersDirOf } from '../lib/config.js'
import { installSampleMock } from '../lib/mock-llm.js'
import { planChunks } from './preparation.js'

/**
 * Phase 3 — translation, chunk flow (docs/plans/translation-slots-chunks.md).
 *
 * Bodies: `planChunks` (preparation.ts) splits every chapter into budget-sized parts and
 * publishes them to the process-local `chunks://body` buffer; `translateChunks` reads the
 * buffer, loads the context slots per chapter and translates part by part. Titles: a separate
 * `batch://?size=5` pipe translates the chapter titles and pastes them into the ru chapter
 * files (frontmatter/heading) — no `titles.json` anymore. Backends are process-level
 * (`.install(mockLlm(...))` in `lib/mock-llm.ts`); nothing here knows about mocks.
 */

/** Sample glue: translated title batch + `chapters` variable -> `{ chapterNum, titleRu }`. */
const titlesToPasteInputs = defineTool<{ text: string }, PasteChapterTitleInput>({
  name: 'titles-to-paste-inputs',
  version: '1.0.0',
  description: 'Maps the translated title batch onto paste-chapter-title inputs.',
  async invoke(env) {
    const chapters = getVariable<string[]>(env, 'chapters') ?? []
    const outs = env.items ?? (Array.isArray(env.item) ? env.item : [env.item])
    const items = chapters.map((markdown, index) => ({
      chapterNum: chapterNumberOf(markdown, index + 1),
      titleRu: titleOf((outs[index] as { text?: string } | undefined)?.text ?? ''),
    }))
    return { ...withItem(env, items[0] as PasteChapterTitleInput), items }
  },
})

/**
 * Sample glue: the RU title of an already written ru chapter doc (frontmatter `title`, else
 * the H1) into `meta.titleRu`, so a rerun keeps the pasted title when the body is rewritten.
 * First run: no ru file yet, no `titleRu` — the body stage falls back to the EN heading and
 * the titles pipe pastes the RU title afterwards.
 */
const ruTitleFromChapterDoc = defineTool<unknown, unknown>({
  name: 'ru-title-from-chapter-doc',
  version: '1.0.0',
  description: 'Sets meta.titleRu from the existing ru chapter doc (frontmatter title, else H1).',
  async invoke(env, ctx) {
    const chapterNum = Number(env.meta.chapterNum ?? 0)
    const path = join(chaptersDirOf(), 'ru', `chapter${chapterNum}.md`)
    if (chapterNum < 1 || !existsSync(path)) return env
    const doc = readChapterDoc(await readFile(path, 'utf-8'))
    const metaTitle = doc.meta?.title
    const titleRu =
      typeof metaTitle === 'string' && metaTitle.trim() !== ''
        ? metaTitle.trim()
        : doc.chapter.title
    if (titleRu === '') return env
    ctx.run.logger.info(`[translate] chapter=${chapterNum} title from ru doc`)
    return { ...env, meta: { ...env.meta, titleRu } }
  },
})

/** Titles: EN chapters → one xml batch request per five chapters → paste into the ru docs. */
const titlesChild = definePipeline({ id: 'practical-translate-titles-child' })
  .use(chaptersToTitleInputs)
  .use(createBatchTitleTranslator({ chaptersDir: chaptersDirOf(), reuseTitles: false }))
  .use(titlesToPasteInputs)
  .use(createPasteChapterTitle({ chaptersDir: chaptersDirOf() }))

export const translateTitles = definePipeline({ id: 'practical-translate-titles' })
  .from('@en-chapters')
  .subflow('batch://?size=5', titlesChild)

/**
 * Bodies: read the planned parts from `chunks://body`, tag terms, load the context slots per
 * chapter, translate part by part, lint parity, assemble the parts and write `chapters/ru/`.
 */
const bodyTranslator = annotate(
  createChapterBodyTranslator({ chaptersDir: chaptersDirOf(), priorTerms: true }),
  useCase('UC012', { name: 'Process items in parallel' }),
)

export const translateChunks = annotate(
  definePipeline({ id: 'practical-translate-chunks' })
    .from('chunks://body')
    .use(ruTitleFromChapterDoc)
    .use(tagWithGlossary(chaptersDirOf()))
    .use(bodyTranslator)
    .use(chapterPairsLinter)
    .use(createTranslateOutputs({ chaptersDir: chaptersDirOf(), titles: false }))
    .to('@chapters'),
  useCase('UC060', { name: 'Translate chapter paragraph-by-paragraph' }),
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

/**
 * Bodies only: `chunks://` is process-local, so the chunk plan and the translation must run
 * in one process (`runner:chapters`).
 */
export const chunks = defineProcess([planChunks, translateChunks], {
  id: 'practical-translate-bodies',
}).install(installSampleMock())

export default defineProcess([planChunks, translateChunks, translateTitles, assemble], {
  id: 'practical-translation',
}).install(installSampleMock())
