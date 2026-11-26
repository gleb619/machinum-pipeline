import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAgentRuntime } from './session.js'
import type {
  AgentEvent,
  PiModules,
  PiSession,
  PiSessionEvent,
  ResolvedAgentConfig,
} from './types.js'

let dir: string

const CONFIG: ResolvedAgentConfig = {
  vaultName: 'agent',
  provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  apiKey: undefined,
  dummyApiKey: true,
  model: {
    id: 'test-model',
    name: 'test-model (ollama)',
    api: 'openai-completions',
    provider: 'ollama',
    baseUrl: 'http://localhost:11434/v1',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 1024,
    maxTokens: 128,
  },
}

interface FakeOptions {
  prompt?: (emit: (event: PiSessionEvent) => void) => Promise<void>
}

function fakePi(options: FakeOptions = {}) {
  const captured: { sessionOptions?: Record<string, unknown>; keys: string[][] } = { keys: [] }
  let listener: ((event: PiSessionEvent) => void) | undefined
  let aborted = false
  let disposed = false
  const session: PiSession = {
    subscribe: (next) => {
      listener = next
      return () => {
        listener = undefined
      }
    },
    prompt: async () => {
      const emit = (event: PiSessionEvent) => listener?.(event)
      if (options.prompt) return options.prompt(emit)
      emit({ type: 'agent_start' })
      emit({ type: 'agent_end' })
    },
    abort: () => {
      aborted = true
    },
    dispose: () => {
      disposed = true
    },
  }
  const agent = {
    createAgentSession: async (sessionOptions: Record<string, unknown>) => {
      captured.sessionOptions = sessionOptions
      return { session }
    },
    defineTool: (spec: unknown) => spec,
    AuthStorage: {
      inMemory: () => ({
        setRuntimeApiKey: (provider: string, key: string) => {
          captured.keys.push([provider, key])
        },
      }),
    },
    SessionManager: { inMemory: () => ({}) },
  }
  const ai = {
    Type: {
      Object: (properties: Record<string, unknown>) => properties,
      Optional: (schema: unknown) => schema,
      String: () => 'string',
      Boolean: () => 'boolean',
      Number: () => 'number',
      Array: (items: unknown) => [items],
    },
  }
  const modules: PiModules = {
    agent: agent as unknown as PiModules['agent'],
    ai: ai as unknown as PiModules['ai'],
  }
  return {
    modules,
    captured,
    isAborted: () => aborted,
    isDisposed: () => disposed,
  }
}

async function runtimeWith(options: FakeOptions, mode: 'assist' | 'book') {
  const fake = fakePi(options)
  const runtime = await createAgentRuntime(
    { cwd: dir, mode },
    {
      loadPi: async () => fake.modules,
      resolveConfig: async () => CONFIG,
      tmpRoot: dir,
    },
  )
  return { runtime, fake }
}

function streamedText(events: AgentEvent[]): string {
  return events
    .filter((event): event is { type: 'text_delta'; text: string } => event.type === 'text_delta')
    .map((event) => event.text)
    .join('')
}

/** One Pi `message_update` carrying an assistant text block. */
function textUpdate(
  type: 'text_start' | 'text_delta' | 'text_end',
  payload: object,
): PiSessionEvent {
  return {
    type: 'message_update',
    assistantMessageEvent: { type, contentIndex: 0, ...payload },
  }
}

describe('createAgentRuntime', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-session-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('maps Pi events to AgentEvents and finishes one turn exactly once', async () => {
    const { runtime, fake } = await runtimeWith(
      {
        prompt: async (emit) => {
          emit({ type: 'agent_start' })
          emit({ type: 'turn_start' })
          emit(textUpdate('text_start', {}))
          emit(textUpdate('text_delta', { delta: 'Hel' }))
          emit({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'mt_list', args: {} })
          emit({
            type: 'tool_execution_end',
            toolCallId: 't1',
            toolName: 'mt_list',
            result: { content: [{ type: 'text', text: 'Pipelines: none' }] },
          })
          emit(textUpdate('text_delta', { delta: 'lo' }))
          emit({ type: 'turn_end', message: { content: [{ type: 'text', text: 'Hello' }] } })
          emit({ type: 'agent_end' })
        },
      },
      'book',
    )

    const events: AgentEvent[] = []
    await runtime.prompt('hi', (event) => events.push(event))
    expect(events.map((event) => event.type)).toEqual([
      'agent_start',
      'text_delta',
      'tool_start',
      'tool_end',
      'text_delta',
      'agent_end',
    ])
    expect(streamedText(events)).toBe('Hello')
    expect(events[3]).toMatchObject({ name: 'mt_list', ok: true, output: 'Pipelines: none' })

    const sessionOptions = fake.captured.sessionOptions
    expect(sessionOptions?.noTools).toBe('builtin')
    expect((sessionOptions?.customTools as unknown[]).length).toBe(5)
    expect(String(sessionOptions?.systemPrompt)).toContain('no filesystem')
    expect(fake.captured.keys).toEqual([['ollama', 'mt-agent-placeholder-key']])
  })

  it('delivers the text of every turn of a tool loop', async () => {
    const { runtime } = await runtimeWith(
      {
        prompt: async (emit) => {
          emit({ type: 'agent_start' })
          // Turn 1: the model announces the tool call and calls it.
          emit({ type: 'turn_start' })
          emit({ type: 'message_start', message: { role: 'assistant' } })
          emit(textUpdate('text_start', {}))
          emit(textUpdate('text_delta', { delta: 'Let me look. ' }))
          emit({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'mt_list', args: {} })
          emit({
            type: 'tool_execution_end',
            toolCallId: 't1',
            toolName: 'mt_list',
            result: { content: [{ type: 'text', text: 'Pipelines: none' }] },
          })
          emit({
            type: 'turn_end',
            message: { content: [{ type: 'text', text: 'Let me look. ' }] },
          })
          // Turn 2: the model answers.
          emit({ type: 'turn_start' })
          emit({ type: 'message_start', message: { role: 'assistant' } })
          emit(textUpdate('text_start', {}))
          emit(textUpdate('text_delta', { delta: 'No pipelines.' }))
          emit({
            type: 'turn_end',
            message: { content: [{ type: 'text', text: 'No pipelines.' }] },
          })
          emit({ type: 'agent_end' })
        },
      },
      'book',
    )

    const events: AgentEvent[] = []
    await runtime.prompt('how many pipelines?', (event) => events.push(event))
    expect(streamedText(events)).toBe('Let me look. No pipelines.')
  })

  it('falls back to the turn_end message when the provider streams no text', async () => {
    const { runtime } = await runtimeWith(
      {
        prompt: async (emit) => {
          emit({ type: 'agent_start' })
          emit({ type: 'turn_end', message: { content: [{ type: 'text', text: 'Answer 1' }] } })
          emit({ type: 'agent_end' })
        },
      },
      'assist',
    )

    const events: AgentEvent[] = []
    await runtime.prompt('one', (event) => events.push(event))
    expect(streamedText(events)).toBe('Answer 1')
  })

  it('delivers a text block the provider sent without deltas', async () => {
    const { runtime } = await runtimeWith(
      {
        prompt: async (emit) => {
          emit({ type: 'agent_start' })
          emit(textUpdate('text_start', {}))
          emit(textUpdate('text_end', { content: 'Whole block.' }))
          emit({ type: 'turn_end', message: { content: [{ type: 'text', text: 'Whole block.' }] } })
          emit({ type: 'agent_end' })
        },
      },
      'book',
    )

    const events: AgentEvent[] = []
    await runtime.prompt('hi', (event) => events.push(event))
    expect(streamedText(events)).toBe('Whole block.')
  })

  it('keeps built-in tools in assist mode and resets state per turn', async () => {
    let turn = 0
    const { runtime, fake } = await runtimeWith(
      {
        prompt: async (emit) => {
          turn += 1
          emit({ type: 'agent_start' })
          emit({
            type: 'turn_end',
            message: { content: [{ type: 'text', text: `Answer ${turn}` }] },
          })
          emit({ type: 'agent_end' })
        },
      },
      'assist',
    )
    expect(fake.captured.sessionOptions?.noTools).toBeUndefined()

    const first: AgentEvent[] = []
    await runtime.prompt('one', (event) => first.push(event))
    expect(streamedText(first)).toBe('Answer 1')

    const second: AgentEvent[] = []
    await runtime.prompt('two', (event) => second.push(event))
    expect(streamedText(second)).toBe('Answer 2')
    expect(second.filter((event) => event.type === 'agent_start')).toHaveLength(1)
  })

  it('reports a prompt failure as agent_end(error) and rethrows', async () => {
    const { runtime } = await runtimeWith(
      {
        prompt: async () => {
          throw new Error('boom')
        },
      },
      'book',
    )
    const events: AgentEvent[] = []
    await expect(runtime.prompt('hi', (event) => events.push(event))).rejects.toThrow('boom')
    expect(events.at(-1)).toEqual({ type: 'agent_end', error: 'boom' })
  })

  it('forwards abort and dispose to the Pi session', async () => {
    const { runtime, fake } = await runtimeWith({}, 'book')
    runtime.abort()
    expect(fake.isAborted()).toBe(true)
    runtime.dispose()
    expect(fake.isDisposed()).toBe(true)
    await expect(runtime.prompt('again', () => undefined)).rejects.toThrow(/disposed/)
  })
})
