import type { AgentMode, ResolvedAgentConfig } from './types.js'

const TOOL_SUMMARY: Record<string, string> = {
  mt_init: 'scaffold mt.json, .mt/ and pipelines/ in the project',
  mt_run: 'run a pipeline file and return its run id/state',
  mt_explain: 'describe a pipeline file without running it',
  mt_info: 'show effective project config, vault entries (masked) and recent runs',
  mt_list: 'list declared pipelines and/or recent runs',
}

const MT_TOOLS = ['mt_init', 'mt_run', 'mt_explain', 'mt_info', 'mt_list'] as const

/** Tools each mode exposes as mt custom tools. */
export function agentToolNames(_mode: AgentMode): readonly string[] {
  return MT_TOOLS
}

/**
 * System prompt for one runtime.
 *
 * `book` is deliberately narrow: the agent operates a book pipeline through the
 * mt tools and has no filesystem or shell access. `assist` may use Pi's built-in
 * file tools as well, but the mt tools remain the way to inspect and run pipelines.
 */
export function buildSystemPrompt(
  mode: AgentMode,
  cwd: string,
  config: ResolvedAgentConfig,
): string {
  const toolList = agentToolNames(mode)
    .map((name) => `- ${name} — ${TOOL_SUMMARY[name]}`)
    .join('\n')
  const common = [
    'You are the mt agent for a machinum-pipeline project.',
    `Project root: ${cwd}`,
    `Endpoint: vault entry "${config.vaultName}" (provider ${config.provider}, model ${config.model.id}).`,
    '',
    'mt pipelines are TypeScript modules: `Source (URI) → [Tool → Tool → …] → Target (URI)`.',
    'Data travels in Exchanges; the DSL is `definePipeline().from(uri).use(tool).flatMap().tap().subflow().fork().to(uri)`.',
    'Runs are checkpointed under `.mt/runs/<runId>/`; a failed/paused run is resumed with `mt resume <runId>`.',
    '',
    'Available mt tools:',
    toolList,
    '',
    'Rules:',
    '- Prefer mt_explain before mt_run when the pipeline definition is unfamiliar.',
    '- Never invent pipeline ids, URIs or run ids; read them with mt_list / mt_explain / mt_info.',
    '- Report the run id and final state after a run.',
    '- Keep answers short and concrete.',
  ]

  if (mode === 'book') {
    return [
      'You are the mt book agent. You operate long-form book pipelines.',
      'You have no filesystem, bash or editor access: use only the mt tools below.',
      '',
      ...common,
    ].join('\n')
  }

  return [
    'You are the mt project assistant. You may read and edit project files with the built-in tools,',
    'and you use the mt tools to inspect and run pipelines.',
    '',
    ...common,
  ].join('\n')
}
