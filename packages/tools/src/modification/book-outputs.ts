import {
  annotate,
  category,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { ToolContext } from '@mt/core'
import { type ChaptersDirOptions, resolveChaptersDir } from '../core/chapters-uri.js'
import { VAR_MD_OUTPUTS, appendMdOutput } from '../core/md-outputs.js'
import { chapterNumberOf } from '../normalization/glossary-extractor.js'
import type { SchemaDocLlmOptions } from '../normalization/schema/llm.js'
import { type SummaryChunkOptions, createSummaryTool } from '../normalization/schema/summary.js'
import { assertSummaryIsShort } from '../normalization/summary-bullets.js'
import { tagTerms } from '../normalization/term-tagger.js'
import { loadGlossaryOrEmpty, titleOf } from '../normalization/translation-stage.js'
import type { TitleTranslatorOutput } from './chapter-translator.js'

/**
 * Emits one `schema/chapter<N>.summary.md` per batched chapter.
 *
 * `createSummaryTool` publishes `summary` (first item) and `summaryByItem` (one per batched
 * input); this glue prefers the per-item values and keeps `summary` for a single chapter.
 */
export const writeSummaries = defineTool<unknown, string>({
  name: 'write-summaries',
  version: '1.1.0',
  description:
    'Emits schema/chapter<N>.summary.md from the `summaryByItem` variable (or `summary` for one chapter).',
  args: [
    itemArg({
      type: 'string[]',
      description: "batched chapter markdown (one summary per chapter); item becomes `''`",
    }),
    variableArg({
      name: 'summaryByItem',
      type: 'array',
      description: 'one summary per batched chapter (preferred over `summary`)',
    }),
    variableArg({
      name: 'summary',
      type: 'string',
      description: 'summary used for a single-chapter batch',
    }),
    variableArg({
      name: 'summaryLlm',
      type: 'object',
      description: 'LLM diagnostics (`lastFailure`) reported in the summary warning',
    }),
    variableArg({
      name: VAR_MD_OUTPUTS,
      type: 'array',
      direction: 'out',
      description: 'one `schema/chapter<N>.summary.md` write intent per chapter',
    }),
  ],
  annotations: [
    tool('TL268', {
      name: 'write-summaries',
      description: 'Emits one schema/chapter<N>.summary.md per chapter.',
      refs: [],
    }),
    category(['serializer']),
  ],
  async invoke(env) {
    const chapters = (env.items ?? [itemOf(env)]).flat() as string[]
    const perItem = getVariable<string[]>(env, 'summaryByItem')
    const single = getVariable<string>(env, 'summary')
    const llmFailure = getVariable<{ lastFailure?: string }>(env, 'summaryLlm')?.lastFailure
    let out = withItem(env, '')
    chapters.forEach((markdown, index) => {
      const number = chapterNumberOf(markdown, index + 1)
      const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? `Chapter ${number}`
      const summary = perItem?.[index] ?? (chapters.length === 1 ? (single ?? '') : '')
      const bullets = assertSummaryIsShort(number, title, summary, markdown, llmFailure)
      out = appendMdOutput(out, {
        name: 'summary',
        subdir: 'schema',
        filename: `chapter${number}.summary.md`,
        content: `# ${title}\n\n## Summary\n\n${bullets.join('\n')}\n`,
      })
    })
    return out
  },
})

/**
 * Builds the summary stage: summarises each batched chapter and emits `schema/chapter<N>.summary.md`.
 */
export function createSummaryWriter(options?: SchemaDocLlmOptions & SummaryChunkOptions) {
  const summarize = createSummaryTool(options)
  const mdOutputsArg = writeSummaries.args?.find((arg) => arg.name === VAR_MD_OUTPUTS)
  if (mdOutputsArg === undefined) {
    throw new Error('summary-writer: write-summaries declares no mdOutputs argument')
  }
  return defineTool<unknown, string>({
    name: 'summary-writer',
    version: '1.0.0',
    description: 'Summarizes each chapter and emits schema/chapter<N>.summary.md.',
    args: [...(summarize.args ?? []), mdOutputsArg],
    annotations: [
      tool('TL291', {
        name: 'summary-writer',
        description: 'Summarizes each chapter and writes its schema summary file.',
        refs: [],
        meta: { alsoCovers: ['TL034', 'TL268'] },
      }),
      category(['serializer']),
    ],
    async invoke(env, ctx) {
      const summarized = await summarize.invoke(env as never, ctx)
      return writeSummaries.invoke(summarized as never, ctx) as never
    },
  })
}

export const summaryWriter = createSummaryWriter()

/** Emits the editable `glossary.json` built by `createGlossaryExtractor`. */
export const writeGlossary = defineTool<unknown, string>({
  name: 'write-glossary',
  version: '1.0.0',
  description: 'Emits glossary.json from the `glossaryJson` variable.',
  args: [
    itemArg({
      required: false,
      description: "input is ignored; the item is replaced by `''`",
    }),
    variableArg({
      name: 'glossaryJson',
      type: 'string',
      description: 'serialized glossary written as `glossary.json`',
    }),
    variableArg({
      name: VAR_MD_OUTPUTS,
      type: 'array',
      direction: 'out',
      description: '`glossary.json` md:// write intent',
    }),
  ],
  annotations: [
    tool('TL269', {
      name: 'write-glossary',
      description: 'Emits the editable glossary.json.',
      refs: ['UC060'],
    }),
    category(['serializer']),
  ],
  async invoke(env) {
    return appendMdOutput(withItem(env, ''), {
      name: 'glossary',
      subdir: '',
      filename: 'glossary.json',
      content: String(getVariable(env, 'glossaryJson') ?? '{"terms":[]}\n'),
    })
  },
})

/** Emits `titles.json` (`{ "<n>": { en, ru } }`) from a title-translator batch. */
export const writeTitles = defineTool<unknown, string>({
  name: 'write-titles',
  version: '1.0.0',
  description: 'Emits titles.json from the translated title batch and the `chapters` variable.',
  args: [
    itemArg({
      type: 'object',
      description: 'translated title batch `{ text }[]`, one per chapter in source order',
    }),
    variableArg({
      name: 'chapters',
      type: 'array',
      description: 'EN chapter markdown providing the chapter numbers and source titles',
    }),
    variableArg({
      name: VAR_MD_OUTPUTS,
      type: 'array',
      direction: 'out',
      description: '`titles.json` md:// write intent',
    }),
  ],
  annotations: [
    tool('TL270', {
      name: 'write-titles',
      description: 'Emits titles.json from the translated title batch.',
      refs: ['UC059'],
    }),
    category(['serializer']),
  ],
  async invoke(env) {
    const chapters = getVariable<string[]>(env, 'chapters') ?? []
    const outputs = (env.items ?? (Array.isArray(itemOf(env)) ? itemOf(env) : [itemOf(env)])) as
      | TitleTranslatorOutput[]
      | TitleTranslatorOutput
    const list = Array.isArray(outputs) ? outputs : [outputs]
    const titles: Record<string, { en: string; ru: string }> = {}
    chapters.forEach((markdown, index) => {
      const number = chapterNumberOf(markdown, index + 1)
      titles[String(number)] = {
        en: titleOf(markdown),
        ru: list[index] ? titleOf(list[index].text) : '',
      }
    })
    return appendMdOutput(withItem(env, ''), {
      name: 'titles',
      subdir: '',
      filename: 'titles.json',
      content: `${JSON.stringify(titles, null, 2)}\n`,
    })
  },
})

const tagWithGlossaryToolAnnotation = tool('TL271', {
  name: 'tag-with-glossary',
  description: 'Wraps glossary terms of every chapter in <term> tags.',
  refs: ['UC060'],
})

/**
 * Tags every batched chapter with the glossary terms (the translator reads the tags).
 * Pass a directory, or `{ chaptersDir?, chaptersUri? }` so the directory can come from an
 * mt.json alias (default `@chapters`).
 */
export function tagWithGlossary(chapters: string | { chaptersDir?: string; chaptersUri?: string }) {
  return defineTool<unknown, string | string[]>({
    name: 'tag-with-glossary',
    version: '1.0.0',
    description: 'Wraps glossary terms of every batched chapter in <term> tags.',
    args: [
      itemArg({
        type: 'string | string[]',
        description: 'chapter markdown, or a batch of it, whose glossary terms are tagged',
      }),
    ],
    annotations: [tagWithGlossaryToolAnnotation, category(['translator'])],
    async invoke(env, ctx: ToolContext) {
      const options: ChaptersDirOptions =
        typeof chapters === 'string' ? { chaptersDir: chapters } : chapters
      const glossaryDir = resolveChaptersDir(ctx, options)
      const glossary = await loadGlossaryOrEmpty(glossaryDir)
      const tag = (markdown: string) => tagTerms(markdown, glossary)
      if (env.items) {
        const tagged = (env.items as unknown[]).flat().map((item) => tag(String(item)))
        return { ...withItem(env, tagged[0] as string), items: tagged }
      }
      return withItem(env, tag(String(itemOf(env))))
    },
  })
}

annotate(tagWithGlossary, tagWithGlossaryToolAnnotation)

/** Chapter number of an EN or RU heading (`# Chapter 10` / `# Глава 10`). */
function headingNumber(markdown: string): number {
  const match = /^#\s*(?:Chapter|Глава)\s*(\d+)/im.exec(markdown)
  return match?.[1] ? Number.parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER
}

/** Sorts chapter markdown by `# Chapter N` / `# Глава N` and collapses the batch into one item. */
export const sortChapters = defineTool<unknown, string[]>({
  name: 'sort-chapters',
  version: '1.0.0',
  description: 'Sorts batched chapter markdown by chapter number.',
  args: [
    itemArg({
      type: 'string[]',
      description: 'batched chapter markdown; sorted by `# Chapter N` / `# Глава N`',
    }),
  ],
  annotations: [
    tool('TL272', {
      name: 'sort-chapters',
      description: 'Sorts batched chapter markdown by chapter number.',
      refs: [],
    }),
    category(['pipeline']),
  ],
  async invoke(env) {
    const chapters = (env.items ?? [itemOf(env)]).flat() as string[]
    const sorted = [...chapters].sort((left, right) => headingNumber(left) - headingNumber(right))
    return withItem(env, sorted)
  },
})
