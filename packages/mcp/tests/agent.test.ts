import type { AgentEvent, AgentRuntime, AgentRuntimeOptions } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { handleToolsCall, handleToolsList } from '../src/handlers.js'
import {
  agentPrompt,
  disposeAgentRuntimes,
  initAgent,
  setAgentRuntimeFactory,
} from '../src/handlers/agent.js'

/** Fake runtime: plays back scripted events per prompt and records calls. */
class FakeRuntime implements AgentRuntime {
  prompts: string[] = []
  aborted = 0
  disposed = 0
  script: AgentEvent[] = []

  async prompt(text: string, onEvent: (event: AgentEvent) => void): Promise<void> {
    this.prompts.push(text)
    for (const event of this.script) onEvent(event)
  }

  abort(): void {
    this.aborted++
  }

  dispose(): void {
    this.disposed++
  }
}

const ROOT = '/project'

let created: FakeRuntime[]
let options: AgentRuntimeOptions[]

beforeEach(() => {
  created = []
  options = []
  setAgentRuntimeFactory(async (opts) => {
    const runtime = new FakeRuntime()
    created.push(runtime)
    options.push(opts)
    return runtime
  })
})

afterEach(() => {
  disposeAgentRuntimes()
  setAgentRuntimeFactory()
})

function lastRuntime(): FakeRuntime {
  const runtime = created[created.length - 1]
  if (!runtime) throw new Error('no runtime was created')
  return runtime
}

describe('agent tools registration', () => {
  it('tools/list exposes agent_init and agent_prompt', () => {
    const names = handleToolsList().tools.map((tool) => tool.name)
    expect(names).toContain('agent_init')
    expect(names).toContain('agent_prompt')
  })
})

describe('agent_init', () => {
  it('creates a book-mode runtime rooted at the project', async () => {
    const result = (await initAgent({}, ROOT)) as Record<string, unknown>
    expect(options).toEqual([{ cwd: ROOT, mode: 'book' }])
    expect(result).toMatchObject({ project: ROOT, mode: 'book', ready: true })
  })

  it('passes mode and model overrides through', async () => {
    await initAgent({ mode: 'assist', model: 'qwen3:8b' }, ROOT)
    expect(options).toEqual([{ cwd: ROOT, mode: 'assist', model: 'qwen3:8b' }])
  })

  it('replaces (disposes) the previous session of the same project', async () => {
    await initAgent({}, ROOT)
    await initAgent({}, ROOT)
    expect(created).toHaveLength(2)
    expect(created[0]?.disposed).toBe(1)
  })

  it('rejects an unknown mode', async () => {
    await expect(initAgent({ mode: 'chaos' }, ROOT)).rejects.toThrow(/'mode' must be one of/)
  })
})

describe('agent_prompt', () => {
  it('returns the collected text and tool trace of one turn', async () => {
    const result = (await agentPrompt({ prompt: 'hi' }, ROOT)) as {
      text: string
      tools: unknown[]
      error?: string
    }
    expect(lastRuntime().prompts).toEqual(['hi'])
    expect(result.text).toBe('')
    expect(result.tools).toEqual([])
    expect(result.error).toBeUndefined()
  })

  it('collects text deltas and tool-call outcomes', async () => {
    await initAgent({}, ROOT)
    lastRuntime().script = [
      { type: 'agent_start' },
      { type: 'text_delta', text: 'hel' },
      { type: 'tool_start', id: '1', name: 'book.read', args: { path: 'books/book1' } },
      { type: 'tool_end', id: '1', name: 'book.read', ok: true, output: '{...}' },
      { type: 'text_delta', text: 'lo' },
      { type: 'agent_end' },
    ]
    const result = (await agentPrompt({ prompt: 'go' }, ROOT)) as Record<string, unknown>
    expect(result).toEqual({
      text: 'hello',
      tools: [{ name: 'book.read', ok: true, output: '{...}' }],
    })
  })

  it('reuses the session created by agent_init', async () => {
    await initAgent({}, ROOT)
    await agentPrompt({ prompt: 'one' }, ROOT)
    await agentPrompt({ prompt: 'two' }, ROOT)
    expect(created).toHaveLength(1)
    expect(lastRuntime().prompts).toEqual(['one', 'two'])
  })

  it('reports an agent_end error without throwing', async () => {
    await initAgent({}, ROOT)
    lastRuntime().script = [
      { type: 'text_delta', text: 'partial' },
      { type: 'agent_end', error: 'model crashed' },
    ]
    const result = (await agentPrompt({ prompt: 'go' }, ROOT)) as Record<string, unknown>
    expect(result).toMatchObject({ text: 'partial', error: 'model crashed' })
  })

  it('requires a non-empty prompt', async () => {
    await expect(agentPrompt({}, ROOT)).rejects.toThrow(/'prompt' must be a non-empty string/)
  })
})

describe('agent tools via handleToolsCall', () => {
  it('agent_init answers with JSON content', async () => {
    const result = await handleToolsCall({ name: 'agent_init', arguments: {} }, ROOT)
    expect(result.isError).toBeUndefined()
    expect(JSON.parse(result.content[0]?.text ?? '')).toMatchObject({
      project: ROOT,
      mode: 'book',
      ready: true,
    })
  })

  it('agent_prompt answers with text and tools', async () => {
    await handleToolsCall({ name: 'agent_init', arguments: {} }, ROOT)
    lastRuntime().script = [{ type: 'text_delta', text: 'done' }, { type: 'agent_end' }]
    const result = await handleToolsCall(
      { name: 'agent_prompt', arguments: { prompt: 'finish' } },
      ROOT,
    )
    expect(result.isError).toBeUndefined()
    expect(JSON.parse(result.content[0]?.text ?? '')).toEqual({ text: 'done', tools: [] })
  })

  it('maps handler failures to an error result', async () => {
    setAgentRuntimeFactory(async () => {
      throw new Error('fake runtime boom')
    })
    const result = await handleToolsCall({ name: 'agent_prompt', arguments: { prompt: 'x' } }, ROOT)
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toMatch(/fake runtime boom/)
  })
})

describe('disposeAgentRuntimes', () => {
  it('disposes every cached runtime', async () => {
    await initAgent({}, `${ROOT}/a`)
    await initAgent({}, `${ROOT}/b`)
    disposeAgentRuntimes()
    expect(created.map((runtime) => runtime.disposed)).toEqual([1, 1])
  })
})
