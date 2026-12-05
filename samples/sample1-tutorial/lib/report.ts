import { basename } from 'node:path'
import {
  defineTool,
  getVariable,
  itemArg,
  itemOf,
  metaArg,
  setVariable,
  variableArg,
  withItem,
} from '@mt/core'
import type { Exchange } from '@mt/core'
import { appendMdOutput } from '@mt/tools'

/**
 * Every LLM pipe of the sample ends with one `report(...)` step: it writes
 * `chapters/<tool>/<name>.md` with the INPUT and the tool OUTPUT in one file, so the
 * quality of the tool can be judged by eye.
 */

/** Remembers the source text in the `input` variable (tools that rewrite `item` would lose it). */
export const keepInput = defineTool<string, string>({
  name: 'keep-input',
  version: '1.0.0',
  description:
    'Copies the item text (or all batched items) into the input variable for the report.',
  args: [
    itemArg({
      type: 'string',
      description: 'item text, or the batched items, saved for the report',
    }),
    variableArg({
      name: 'input',
      type: 'string',
      direction: 'out',
      description: 'source text the report prints',
    }),
  ],
  async invoke(env) {
    const input = (env.items ?? [itemOf(env)]).join('\n\n---\n\n')
    return setVariable(env, 'input', input)
  },
})

export interface ReportSpec {
  /** Pipe name, e.g. `summary`. */
  tool: string
  /** Backend used (printed in the report header). */
  llm: { tool: string; model: string }
  /** What the tool produced, as text, plus optional run info (attempts, fallback flag, ...). */
  render: (env: Exchange<unknown>) => { output: string; info?: unknown }
  /** Output file name. Default: the name of the source file. */
  filename?: string
}

/** Wraps text in a fence longer than any fence inside it. */
function fenced(text: string, lang = 'text'): string {
  return `~~~~${lang}\n${text.trimEnd()}\n~~~~`
}

/** Writes the side-by-side report through the `md://` target of the pipe. */
export function report(spec: ReportSpec) {
  return defineTool<unknown, string>({
    name: `report-${spec.tool}`,
    version: '1.0.0',
    description: 'Renders input + tool output as one markdown report (mdOutputs).',
    args: [
      itemArg({ description: 'envelope the report renderer reads the tool output from' }),
      metaArg({
        name: 'filePath',
        type: 'string',
        description: 'source file path naming the report',
      }),
      variableArg({
        name: 'input',
        type: 'string',
        description: 'source text printed in the report input section',
      }),
      variableArg({
        name: 'mdOutputs',
        type: 'array',
        direction: 'out',
        description: 'markdown report output intent',
      }),
    ],
    async invoke(env) {
      const source = typeof env.meta.filePath === 'string' ? basename(env.meta.filePath) : undefined
      const filename = spec.filename ?? source ?? `${spec.tool}.md`
      const { output, info } = spec.render(env)
      const input = getVariable<string>(env, 'input') ?? ''
      const md = [
        `# ${spec.tool}${source ? ` - ${source}` : ''}`,
        '',
        `backend: \`${spec.llm.tool}\` - model: \`${spec.llm.model}\``,
        '',
        '## Input',
        '',
        fenced(input),
        '',
        '## Output',
        '',
        fenced(output),
        ...(info === undefined
          ? []
          : ['', '## Run info', '', fenced(JSON.stringify(info, null, 2), 'json')]),
        '',
      ].join('\n')
      return appendMdOutput(withItem(env, md), {
        name: spec.tool,
        subdir: '',
        filename,
        content: md,
      })
    },
  })
}
