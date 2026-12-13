import {
  annotate,
  category,
  defineStage,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  setVariable,
  tool,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange, Stage, ToolContext } from '@mt/core'
import { type ChaptersDirOptions, resolveChaptersDir } from '../core/chapters-uri.js'
import { VAR_MD_OUTPUTS, appendMdOutput } from '../core/md-outputs.js'
import { toolStageChain } from '../core/stage-chain.js'
import { chapterNumberOf } from '../normalization/glossary-extractor.js'
import {
  type NotesSummaryOptions,
  type SummaryChunkOptions,
  createNotesSummaryTool,
  createSummaryTool,
  renderSummaryNotes,
} from '../normalization/schema/summary.js'
import { assertSummaryIsShort } from '../normalization/summary-bullets.js'
import { type Glossary, tagTerms } from '../normalization/term-tagger.js'
import { loadGlossaryOrEmpty, titleOf } from '../normalization/translation-stage.js'
import type { TitleTranslatorOutput } from './title-translator.js'

/** Stage payload: the batch inputs and the variables the summaries are built from. */
interface SummarySources {
  env: Exchange<unknown>
  chapters: string[]
  perItem: string[] | undefined
  single: string | undefined
  llmFailure: string | undefined
}

/** Stage payload after `compose`: the envelope carrying one summary intent per chapter. */
interface SummaryComposed extends SummarySources {
  out: Exchange<string>
}

const writeSummariesStages: [
  Stage<Exchange<unknown>, SummarySources, ToolContext>,
  Stage<SummarySources, SummaryComposed, ToolContext>,
  Stage<SummaryComposed, Exchange<string>, ToolContext>,
] = [
  defineStage<Exchange<unknown>, SummarySources, ToolContext>('collect', (env) => ({
    env,
    chapters: (env.items ?? [itemOf(env)]).flat() as string[],
    perItem: getVariable<string[]>(env, 'summaryByItem'),
    single: getVariable<string>(env, 'summary'),
    llmFailure: getVariable<{ lastFailure?: string }>(env, 'summaryLlm')?.lastFailure,
  })),
  defineStage<SummarySources, SummaryComposed, ToolContext>('compose', (s) => {
    let out = withItem(s.env, '')
    s.chapters.forEach((markdown, index) => {
      const number = chapterNumberOf(markdown, index + 1)
      const title = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim() ?? `Chapter ${number}`
      const summary = s.perItem?.[index] ?? (s.chapters.length === 1 ? (s.single ?? '') : '')
      const bullets = assertSummaryIsShort(number, title, summary, markdown, s.llmFailure)
      out = appendMdOutput(out, {
        name: 'summary',
        subdir: 'schema',
        filename: `chapter${number}.summary.md`,
        content: `# ${title}\n\n## Summary\n\n${bullets.join('\n')}\n`,
      })
    })
    return { ...s, out }
  }),
  defineStage<SummaryComposed, Exchange<string>, ToolContext>('emit', (s) => s.out),
]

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
  async invoke(env, ctx) {
    const chain = toolStageChain<Exchange<unknown>, Exchange<string>, ToolContext>(
      'write-summaries',
      ctx,
      env.id,
      ...writeSummariesStages,
    )
    return chain(env, ctx)
  },
})

/** Maps the notes tool's per-item / LLM variables onto the variables `write-summaries` reads. */
function notesForWriteSummaries(env: Exchange<unknown>): Exchange<unknown> {
  const notesByItem = getVariable<string[][]>(env, 'summaryNotesByItem')
  const llm = getVariable<{ lastFailure?: string }>(env, 'summaryNotesLlm')
  let out = env
  if (notesByItem !== undefined) {
    out = setVariable(out, 'summaryByItem', notesByItem.map(renderSummaryNotes))
  }
  if (llm !== undefined) out = setVariable(out, 'summaryLlm', llm)
  return out
}

/**
 * Builds the summary stage: summarises each batched chapter and emits `schema/chapter<N>.summary.md`.
 *
 * With `notesFormat` set, the stage runs `createNotesSummaryTool` for `count` notes per chapter
 * (`'json'` requests the strict `{ notes }` schema); without it, the default `createSummaryTool`
 * paragraph route is unchanged.
 */
export function createSummaryWriter(options?: NotesSummaryOptions & SummaryChunkOptions) {
  const { notesFormat, ...rest } = options ?? {}
  const summarize =
    notesFormat === undefined
      ? createSummaryTool(rest)
      : createNotesSummaryTool({ notesFormat, ...rest })
  const mdOutputsArg = writeSummaries.args?.find((arg) => arg.name === VAR_MD_OUTPUTS)
  if (mdOutputsArg === undefined) {
    throw new Error('summary-writer: write-summaries declares no mdOutputs argument')
  }
  return defineTool<unknown, string>({
    name: 'summary-writer',
    version: '1.1.0',
    description: 'Summarizes each chapter and emits schema/chapter<N>.summary.md.',
    args: [...(summarize.args ?? []), mdOutputsArg],
    annotations: [
      tool('TL291', {
        name: 'summary-writer',
        description: 'Summarizes each chapter and writes its schema summary file.',
        refs: [],
        meta: { alsoCovers: ['TL034', 'TL268', 'TL221'] },
      }),
      category(['serializer']),
    ],
    async invoke(env, ctx) {
      const summarized = await summarize.invoke(env as never, ctx)
      const writable = notesFormat === undefined ? summarized : notesForWriteSummaries(summarized)
      return writeSummaries.invoke(writable as never, ctx) as never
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

/** Stage payload: the EN chapters and the translated title batch in source order. */
interface TitlesSources {
  env: Exchange<unknown>
  chapters: string[]
  list: TitleTranslatorOutput[]
}

/** Stage payload after `compose`: the `titles.json` map. */
interface TitlesComposed extends TitlesSources {
  titles: Record<string, { en: string; ru: string }>
}

const writeTitlesStages: [
  Stage<Exchange<unknown>, TitlesSources, ToolContext>,
  Stage<TitlesSources, TitlesComposed, ToolContext>,
  Stage<TitlesComposed, Exchange<string>, ToolContext>,
] = [
  defineStage<Exchange<unknown>, TitlesSources, ToolContext>('collect', (env) => {
    const outputs = (env.items ?? (Array.isArray(itemOf(env)) ? itemOf(env) : [itemOf(env)])) as
      | TitleTranslatorOutput[]
      | TitleTranslatorOutput
    return {
      env,
      chapters: getVariable<string[]>(env, 'chapters') ?? [],
      list: Array.isArray(outputs) ? outputs : [outputs],
    }
  }),
  defineStage<TitlesSources, TitlesComposed, ToolContext>('compose', (s) => {
    const titles: Record<string, { en: string; ru: string }> = {}
    s.chapters.forEach((markdown, index) => {
      const number = chapterNumberOf(markdown, index + 1)
      titles[String(number)] = {
        en: titleOf(markdown),
        ru: s.list[index] ? titleOf(s.list[index].text) : '',
      }
    })
    return { ...s, titles }
  }),
  defineStage<TitlesComposed, Exchange<string>, ToolContext>('emit', (s) =>
    appendMdOutput(withItem(s.env, ''), {
      name: 'titles',
      subdir: '',
      filename: 'titles.json',
      content: `${JSON.stringify(s.titles, null, 2)}\n`,
    }),
  ),
]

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
  async invoke(env, ctx) {
    const chain = toolStageChain<Exchange<unknown>, Exchange<string>, ToolContext>(
      'write-titles',
      ctx,
      env.id,
      ...writeTitlesStages,
    )
    return chain(env, ctx)
  },
})

const tagWithGlossaryToolAnnotation = tool('TL271', {
  name: 'tag-with-glossary',
  description: 'Wraps glossary terms of every chapter in <term> tags.',
  refs: ['UC060'],
})

/** Stage payload: the envelope and the resolved chapter directory. */
interface TagResolved {
  env: Exchange<unknown>
  glossaryDir: string
}

/** Stage payload after `load`: the glossary read from the chapter directory. */
interface TagLoaded extends TagResolved {
  glossary: Glossary
}

/**
 * Tags every batched chapter with the glossary terms (the translator reads the tags).
 * Pass a directory, or `{ chaptersDir?, chaptersUri? }` so the directory can come from an
 * mt.json alias (default `@chapters`).
 */
export function tagWithGlossary(chapters: string | { chaptersDir?: string; chaptersUri?: string }) {
  const options: ChaptersDirOptions =
    typeof chapters === 'string' ? { chaptersDir: chapters } : chapters

  const stages: [
    Stage<Exchange<unknown>, TagResolved, ToolContext>,
    Stage<TagResolved, TagLoaded, ToolContext>,
    Stage<TagLoaded, Exchange<string | string[]>, ToolContext>,
  ] = [
    defineStage<Exchange<unknown>, TagResolved, ToolContext>('resolve', (env, ctx) => ({
      env,
      glossaryDir: resolveChaptersDir(ctx, options),
    })),
    defineStage<TagResolved, TagLoaded, ToolContext>('load', async (s) => ({
      ...s,
      glossary: await loadGlossaryOrEmpty(s.glossaryDir),
    })),
    defineStage<TagLoaded, Exchange<string | string[]>, ToolContext>('tag', (s) => {
      const tag = (markdown: string) => tagTerms(markdown, s.glossary)
      if (s.env.items) {
        const tagged = (s.env.items as unknown[]).flat().map((item) => tag(String(item)))
        return { ...withItem(s.env, tagged[0] as string), items: tagged }
      }
      return withItem(s.env, tag(String(itemOf(s.env))))
    }),
  ]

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
      const chain = toolStageChain<Exchange<unknown>, Exchange<string | string[]>, ToolContext>(
        'tag-with-glossary',
        ctx,
        env.id,
        ...stages,
      )
      return chain(env, ctx)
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
