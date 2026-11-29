import { mtExplain, mtInfo, mtInit, mtList, mtRun } from './operations.js'
import type {
  AgentToolArgs,
  AgentToolContext,
  PiAiModule,
  PiCodingAgentModule,
  PiToolSpec,
  PiTypeBuilder,
} from './types.js'

/** mt tools exposed to Pi as `customTools`. */
export const MT_AGENT_TOOL_NAMES = [
  'mt_init',
  'mt_run',
  'mt_explain',
  'mt_info',
  'mt_list',
] as const

export type MtAgentToolName = (typeof MT_AGENT_TOOL_NAMES)[number]

interface ToolSpec {
  name: MtAgentToolName
  label: string
  description: string
  parameters: (type: PiTypeBuilder) => unknown
}

// constants-allow: typed with a module-local type
const SPECS: readonly ToolSpec[] = [
  {
    name: 'mt_init',
    label: 'Initialize mt project',
    description:
      'Scaffold mt.json, .mt/runs, .mt/cache and pipelines/ in the project. Never overwrites mt.json unless force is true.',
    parameters: (type) =>
      type.Object({
        name: type.Optional(type.String({ description: 'Project name' })),
        force: type.Optional(type.Boolean({ description: 'Overwrite an existing mt.json' })),
      }),
  },
  {
    name: 'mt_run',
    label: 'Run pipeline',
    description:
      'Execute one pipeline file (or a named export) in the project and return the run id and final state.',
    parameters: (type) =>
      type.Object({
        pipeline: type.String({ description: 'Pipeline file, relative to the project root' }),
        name: type.Optional(type.String({ description: 'Named export (pipeline or process)' })),
      }),
  },
  {
    name: 'mt_explain',
    label: 'Explain pipeline',
    description:
      'Describe a pipeline file without running it: runnable kind, steps, sources, tools and targets.',
    parameters: (type) =>
      type.Object({
        pipeline: type.String({ description: 'Pipeline file, relative to the project root' }),
        name: type.Optional(type.String({ description: 'Named export (pipeline or process)' })),
      }),
  },
  {
    name: 'mt_info',
    label: 'Project info',
    description:
      'Show the effective project config, vault entries with secrets masked, and recent runs.',
    parameters: (type) =>
      type.Object({
        runs: type.Optional(
          type.Number({ description: 'How many recent runs to show (default 5)' }),
        ),
      }),
  },
  {
    name: 'mt_list',
    label: 'List pipelines and runs',
    description: 'List declared pipeline files and recent runs.',
    parameters: (type) =>
      type.Object({
        runs: type.Optional(type.Boolean({ description: 'Include recent runs (default true)' })),
      }),
  },
]

/** Build Pi tool definitions for one runtime. */
export function createAgentTools(
  agent: PiCodingAgentModule,
  ai: PiAiModule,
  ctx: AgentToolContext,
): unknown[] {
  return SPECS.map((spec) =>
    agent.defineTool({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: spec.parameters(ai.Type),
      execute: async (_toolCallId, params, signal) => {
        const text = await runAgentTool(spec.name, params ?? {}, { ...ctx, signal })
        return { content: [{ type: 'text', text }], details: {} }
      },
    } satisfies PiToolSpec),
  )
}

/** Dispatch one mt tool call. Kept Pi-free so it is directly unit-testable. */
export async function runAgentTool(
  name: string,
  args: AgentToolArgs,
  ctx: AgentToolContext,
): Promise<string> {
  switch (name) {
    case 'mt_init':
      return mtInit(args, ctx)
    case 'mt_run':
      return mtRun(args, ctx)
    case 'mt_explain':
      return mtExplain(args, ctx)
    case 'mt_info':
      return mtInfo(args, ctx)
    case 'mt_list':
      return mtList(args, ctx)
    default:
      throw new Error(
        `Unknown mt agent tool "${name}". Available tools: ${MT_AGENT_TOOL_NAMES.join(', ')}`,
      )
  }
}
