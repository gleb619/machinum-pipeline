import type { AgentEvent, AgentMode, AgentRuntime, AgentRuntimeOptions } from '@mt/core'
import { createAgentRuntime } from '@mt/core'
import { readRequiredString } from './util.js'

/** Factory behind the agent tools; replaceable in tests to inject a fake runtime. */
export type AgentRuntimeFactory = (options: AgentRuntimeOptions) => Promise<AgentRuntime>

let runtimeFactory: AgentRuntimeFactory = createAgentRuntime

/** Test seam: swap the runtime factory (omit the argument to restore the default). */
export function setAgentRuntimeFactory(factory?: AgentRuntimeFactory): void {
  runtimeFactory = factory ?? createAgentRuntime
}

/** One runtime per project root, reused across `agent_prompt` calls. */
const runtimes = new Map<string, AgentRuntime>()

/** Dispose every cached runtime (server shutdown and test cleanup). */
export function disposeAgentRuntimes(): void {
  for (const runtime of runtimes.values()) runtime.dispose()
  runtimes.clear()
}

// constants-allow: typed with a module-local type
const MODES: readonly AgentMode[] = ['assist', 'book']

function readMode(args: Record<string, unknown>): AgentMode {
  const value = args.mode
  if (value === undefined) return 'book'
  if (typeof value !== 'string' || !(MODES as readonly string[]).includes(value)) {
    throw new Error(`Invalid arguments for 'agent_init': 'mode' must be one of ${MODES.join('|')}`)
  }
  return value as AgentMode
}

function readModel(args: Record<string, unknown>): string | undefined {
  const value = args.model
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error("Invalid arguments for 'agent_init': 'model' must be a non-empty string")
  }
  return value
}

/** Drop and recreate the agent session of a project (`agent_init`). */
export async function initAgent(
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<unknown> {
  const mode = readMode(args)
  const model = readModel(args)
  runtimes.get(projectRoot)?.dispose()
  runtimes.delete(projectRoot)
  const runtime = await runtimeFactory({
    cwd: projectRoot,
    mode,
    ...(model === undefined ? {} : { model }),
  })
  runtimes.set(projectRoot, runtime)
  return { project: projectRoot, mode, ...(model === undefined ? {} : { model }), ready: true }
}

/** One finished tool call of a turn. */
interface AgentToolTrace {
  name: string
  ok: boolean
  output: string
}

/** Run one agent turn (`agent_prompt`); creates the book-mode session on first use. */
export async function agentPrompt(
  args: Record<string, unknown>,
  projectRoot: string,
): Promise<unknown> {
  const prompt = readRequiredString(args, 'agent_prompt', 'prompt')
  let runtime = runtimes.get(projectRoot)
  if (!runtime) {
    runtime = await runtimeFactory({ cwd: projectRoot, mode: 'book' })
    runtimes.set(projectRoot, runtime)
  }

  let text = ''
  const tools: AgentToolTrace[] = []
  let error: string | undefined
  const onEvent = (event: AgentEvent): void => {
    switch (event.type) {
      case 'text_delta':
        text += event.text
        break
      case 'tool_end':
        tools.push({ name: event.name, ok: event.ok, output: event.output })
        break
      case 'agent_end':
        if (event.error !== undefined) error = event.error
        break
      default:
        break
    }
  }
  await runtime.prompt(prompt, onEvent)
  return { text, tools, ...(error === undefined ? {} : { error }) }
}
