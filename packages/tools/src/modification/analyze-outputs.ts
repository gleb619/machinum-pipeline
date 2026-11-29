import {
  category,
  defineStage,
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  tool,
  variableArg,
  withItem,
  wrap,
} from '@mt/core'
import type { Exchange, ToolContext } from '@mt/core'
import { VAR_MD_OUTPUTS, appendMdOutput } from '../core/md-outputs.js'
import { chapterNumberOf } from '../normalization/glossary-extractor.js'
import { chapterTitle } from '../normalization/heuristic-summary.js'

export interface AnalyzeOutputsOptions {
  /** Subfolder of the per-chapter summaries. Default: `schema`. */
  summaryDir?: string
  /** Subfolder of the tagged copies. Default: `en-tagged`. */
  taggedDir?: string
  /** Glossary file name (target root). Default: `glossary.json`. */
  glossaryFile?: string
  /** Relation graph file name (target root). Default: `glossary.graph.json`. */
  graphFile?: string
  /** Log a one-line stats message. Default: true. */
  log?: boolean
}

/** Resolved output layout of one tool instance, threaded through the chain input. */
type AnalyzeLayout = {
  summaryDir: string
  taggedDir: string
  glossaryFile: string
  graphFile: string
  log: boolean
}

/** Chain input: the envelope plus the layout of the instance that received it. */
type AnalyzeRun = { env: Exchange<string | string[]>; layout: AnalyzeLayout }

/** Stage payload after `collect`: the batch inputs and the variables the artifacts are built from. */
type AnalyzeSources = AnalyzeRun & {
  inputs: string[]
  summaries: string[]
  tagged: string[]
}

/** After an intent stage: the envelope carrying the `mdOutputs` appended so far. */
type AnalyzeIntents = AnalyzeSources & { out: Exchange<string> }

/** Stage: the batch inputs plus the variables the artifacts are built from. */
const collectStage = defineStage('collect', (run: AnalyzeRun) => {
  const { env } = run
  return {
    ...run,
    inputs: (env.items ?? [itemOf(env)]).flat(),
    summaries: getVariable<string[]>(env, 'summaryByItem') ?? [],
    tagged: getVariable<string[]>(env, 'taggedItems') ?? [],
  }
})

/** Stage: the per-chapter summary and tagged-copy intents. */
const chapterIntentsStage = defineStage('chapter-intents', (s: AnalyzeSources) => {
  const { summaryDir, taggedDir } = s.layout
  let out = withItem(s.env, '')
  s.inputs.forEach((md, i) => {
    const n = chapterNumberOf(md, i + 1)
    const title = chapterTitle(md) || `Chapter ${n}`
    out = appendMdOutput(out, {
      name: 'summary',
      subdir: summaryDir,
      filename: `chapter${n}.summary.md`,
      content: `# ${title}\n\n## Summary\n\n${s.summaries[i] ?? ''}\n`,
    })
    out = appendMdOutput(out, {
      name: taggedDir,
      subdir: taggedDir,
      filename: `chapter${n}.md`,
      content: s.tagged[i] ?? md,
    })
  })
  return { ...s, out }
})

/** Stage: the glossary and (when present) relation-graph intents, both at the target root. */
const glossaryIntentsStage = defineStage('glossary-intents', (s: AnalyzeIntents) => {
  const { glossaryFile, graphFile } = s.layout
  let out = appendMdOutput(s.out, {
    name: 'glossary',
    subdir: '',
    filename: glossaryFile,
    content: String(getVariable(s.env, 'glossaryJson') ?? ''),
  })
  const graphJson = getVariable(s.env, 'glossaryGraphJson')
  if (typeof graphJson === 'string' && graphJson !== '') {
    out = appendMdOutput(out, {
      name: 'glossary-graph',
      subdir: '',
      filename: graphFile,
      content: graphJson,
    })
  }
  return { ...s, out }
})

/** Stage: one stats line, then the finished envelope. */
const reportStage = defineStage('report', (s: AnalyzeIntents, ctx: ToolContext) => {
  if (s.layout.log) {
    const glossary = getVariable<{ terms: unknown[] }>(s.env, 'glossary')
    ctx.run.logger.info(
      `[analyze] ${s.inputs.length} chapters, ${glossary?.terms.length ?? 0} glossary terms`,
    )
  }
  return s.out
})

/** The `analyze-outputs` chain, exported for `intercept(...)`. */
export const analyzeOutputsChain = wrap<AnalyzeRun, Exchange<string>, ToolContext>(
  'analyze-outputs',
  collectStage,
  chapterIntentsStage,
  glossaryIntentsStage,
  reportStage,
)

/**
 * Turns an analysis batch into `mdOutputs` write intents (for an `md://` target):
 *
 * - `<summaryDir>/chapter<N>.summary.md`  (`# title` + `## Summary` from variable `summaryByItem`)
 * - `<taggedDir>/chapter<N>.md`            (variable `taggedItems`, else the input)
 * - `<glossaryFile>`                       (variable `glossaryJson`)
 * - `<graphFile>`                          (variable `glossaryGraphJson`, when the extractor built one)
 *
 * Run after `heuristicSummaryTool` / `glossaryExtractor` / `termTagger`. Item becomes `''`.
 * The invoke is the {@link analyzeOutputsChain} stage chain (`collect` → `chapter-intents` →
 * `glossary-intents` → `report`), so every artifact group is separately interceptable.
 */
export function createAnalyzeOutputs(options: AnalyzeOutputsOptions = {}) {
  const layout: AnalyzeLayout = {
    summaryDir: options.summaryDir ?? 'schema',
    taggedDir: options.taggedDir ?? 'en-tagged',
    glossaryFile: options.glossaryFile ?? 'glossary.json',
    graphFile: options.graphFile ?? 'glossary.graph.json',
    log: options.log !== false,
  }
  const { summaryDir, taggedDir, glossaryFile, graphFile } = layout
  return defineTool<string | string[], string>({
    name: 'analyze-outputs',
    version: '1.0.0',
    description: `Emits ${summaryDir}/chapter<N>.summary.md, ${taggedDir}/chapter<N>.md, ${glossaryFile} and ${graphFile}.`,
    args: [
      itemArg({
        type: 'string[]',
        required: false,
        description: "batch chapter markdown; the item is replaced by `''`",
      }),
      variableArg({
        name: 'summaryByItem',
        type: 'array',
        description: 'one summary per batched chapter (from `heuristic-summary`)',
      }),
      variableArg({
        name: 'taggedItems',
        type: 'array',
        description: 'glossary-tagged chapter markdown, one per batched chapter',
      }),
      variableArg({
        name: 'glossaryJson',
        type: 'string',
        description: 'serialized glossary written to the glossary file',
      }),
      variableArg({
        name: 'glossaryGraphJson',
        type: 'string',
        description: 'serialized relation graph written when present',
      }),
      variableArg({
        name: 'glossary',
        type: 'object',
        description: 'glossary used only for the logged term count',
      }),
      variableArg({
        name: VAR_MD_OUTPUTS,
        type: 'array',
        direction: 'out',
        description: 'summary, tagged, glossary and graph md:// write intents',
      }),
    ],
    annotations: [
      tool('TL201', {
        name: 'analyze-outputs',
        description:
          'Emits mdOutputs intents for summaries, tagged chapters, glossary and graph artifacts.',
        refs: [],
      }),
      category(['analyzer']),
    ],
    invoke: (env, ctx) => analyzeOutputsChain({ env, layout }, ctx),
  })
}

/** Analyze outputs with the default layout (`schema/`, `en-tagged/`, `glossary.json`). */
export const analyzeOutputs = createAnalyzeOutputs()
