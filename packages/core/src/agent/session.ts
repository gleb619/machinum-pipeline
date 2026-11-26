import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { resolveAgentConfig } from './config.js'
import { buildSystemPrompt } from './prompt.js'
import { createAgentTools } from './tools.js'
import type {
  AgentEvent,
  AgentRuntime,
  AgentRuntimeDeps,
  AgentRuntimeOptions,
  PiModules,
  PiSession,
  PiSessionEvent,
} from './types.js'

const PI_AGENT_PACKAGE: string = '@mariozechner/pi-coding-agent'
const PI_AI_PACKAGE: string = '@mariozechner/pi-ai'

/** Load Pi lazily so `@mt/core` works when the optional dependencies are absent. */
export async function loadPiModules(): Promise<PiModules> {
  try {
    const agent = (await import(PI_AGENT_PACKAGE)) as unknown as PiModules['agent']
    const ai = (await import(PI_AI_PACKAGE)) as unknown as PiModules['ai']
    return { agent, ai }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    // A compiled Bun binary embeds the app but never the optional Pi packages; saying
    // "install them" would be misleading there.
    if (process.argv[1]?.startsWith('/$bunfs') === true) {
      throw new Error(
        `The mt agent is unavailable in the single-file mt binary: the optional dependencies ${PI_AGENT_PACKAGE} and ${PI_AI_PACKAGE} are not embedded. Use the npm install of mt (Node) to run the agent.`,
      )
    }
    throw new Error(
      `The mt agent needs the optional dependencies ${PI_AGENT_PACKAGE} and ${PI_AI_PACKAGE} (install them in the mt installation): ${detail}`,
    )
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function blockText(value: unknown): string {
  if (typeof value === 'string') return value
  const block = record(value)
  if (!block) return ''
  if (block.type !== undefined && block.type !== 'text') return ''
  return typeof block.text === 'string' ? block.text : ''
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(blockText).join('')
}

function messageText(event: PiSessionEvent): string {
  for (const key of ['message', 'assistantMessage', 'response']) {
    const message = record(event[key])
    if (message) {
      const text = contentText(message.content)
      if (text) return text
    }
  }
  return contentText(event.content)
}

/** One text block of an assistant message, identified by its content index. */
interface TextBlock {
  /** Text already streamed for this block. */
  streamed: string
}

/**
 * The assistant-message event of a Pi `message_update`.
 *
 * Pi nests it under `assistantMessageEvent`: `{ type: 'text_start' | 'text_delta' |
 * 'text_end', contentIndex, delta?, content? }`.
 */
function assistantUpdate(event: PiSessionEvent): Record<string, unknown> | undefined {
  return record(event.assistantMessageEvent)
}

interface ToolEvent {
  id: string
  name: string
  args: unknown
}

function toolEvent(event: PiSessionEvent): ToolEvent {
  return {
    id: typeof event.toolCallId === 'string' ? event.toolCallId : '',
    name: typeof event.toolName === 'string' ? event.toolName : '',
    args: event.args ?? event.input,
  }
}

function toolOutput(event: PiSessionEvent): string {
  if (typeof event.output === 'string') return event.output
  const direct = contentText(event.result)
  if (direct) return direct
  const result = record(event.result)
  if (result) {
    const text = contentText(result.content)
    if (text) return text
  }
  const error = event.error
  if (error instanceof Error) return error.message
  return typeof error === 'string' ? error : ''
}

function eventError(event: PiSessionEvent): string | undefined {
  const error = event.error ?? event.errorMessage
  if (error instanceof Error) return error.message
  return typeof error === 'string' && error !== '' ? error : undefined
}

/**
 * Create one headless agent runtime.
 *
 * Pi is imported lazily at call time; `deps` exists so tests can supply a fake
 * session and a canned config. The returned runtime is single-turn-at-a-time.
 */
export async function createAgentRuntime(
  options: AgentRuntimeOptions,
  deps: AgentRuntimeDeps = {},
): Promise<AgentRuntime> {
  const cwd = resolve(options.cwd)
  const config = await (deps.resolveConfig ?? defaultConfig(deps))(options)
  const pi = await (deps.loadPi ?? loadPiModules)()
  const authStorage = pi.agent.AuthStorage.inMemory()
  authStorage.setRuntimeApiKey(config.model.provider, config.apiKey ?? 'mt-agent-placeholder-key')
  const agentDir = await mkdtemp(join(deps.tmpRoot ?? tmpdir(), 'mt-agent-'))
  const ctx = { cwd, mode: options.mode }
  const customTools = createAgentTools(pi.agent, pi.ai, ctx)

  let session: PiSession
  try {
    const created = await pi.agent.createAgentSession({
      model: config.model,
      authStorage,
      agentDir,
      sessionManager: pi.agent.SessionManager.inMemory(),
      ...(options.mode === 'book' ? { noTools: 'builtin' } : {}),
      customTools,
      thinkingLevel: 'off',
      systemPrompt: buildSystemPrompt(options.mode, cwd, config),
    })
    session = created.session
  } catch (error) {
    await rm(agentDir, { recursive: true, force: true })
    throw error
  }

  return new PiAgentRuntime(session, agentDir)
}

function defaultConfig(deps: AgentRuntimeDeps) {
  return (options: AgentRuntimeOptions) =>
    resolveAgentConfig({
      cwd: options.cwd,
      ...(options.vaultName === undefined ? {} : { vaultName: options.vaultName }),
      ...(options.model === undefined ? {} : { model: options.model }),
      env: deps.env ?? process.env,
    })
}

class PiAgentRuntime implements AgentRuntime {
  private listener: ((event: AgentEvent) => void) | undefined
  private readonly unsubscribe: () => void
  private running = false
  private ended = false
  private started = false
  /** Text blocks of the assistant message being streamed, by content index. */
  private readonly blocks = new Map<number, TextBlock>()
  /** Text already emitted for the current assistant message. */
  private message = ''
  private disposed = false

  constructor(
    private readonly session: PiSession,
    private readonly agentDir: string,
  ) {
    this.unsubscribe = session.subscribe((event) => this.onPiEvent(event))
  }

  async prompt(text: string, onEvent: (event: AgentEvent) => void): Promise<void> {
    if (this.disposed) throw new Error('Agent runtime is disposed')
    if (this.running) throw new Error('Agent turn already running')
    this.running = true
    this.listener = onEvent
    this.ended = false
    this.started = false
    this.resetMessage()
    try {
      await this.session.prompt(text)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.finish({ type: 'agent_end', error: message })
      throw error
    } finally {
      this.finish({ type: 'agent_end' })
      this.running = false
      this.listener = undefined
    }
  }

  abort(): void {
    try {
      this.session.abort?.()
    } catch {
      // Aborting an already-finished turn is a no-op.
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.abort()
    try {
      this.unsubscribe()
    } catch {
      // Unsubscribing an already-closed session is a no-op.
    }
    try {
      this.session.dispose?.()
    } catch {
      // Disposal is best effort; the temp dir is removed regardless.
    }
    void rm(this.agentDir, { recursive: true, force: true }).catch(() => undefined)
  }

  private emit(event: AgentEvent): void {
    try {
      this.listener?.(event)
    } catch {
      // A broken consumer must never abort the turn.
    }
  }

  private finish(event: AgentEvent): void {
    if (this.ended) return
    this.ended = true
    this.emit(event)
  }

  private onPiEvent(event: PiSessionEvent): void {
    switch (event.type) {
      case 'agent_start':
        if (!this.started) {
          this.started = true
          this.emit({ type: 'agent_start' })
        }
        break
      case 'turn_start':
        // A new turn means a new assistant message: its text is tracked on its own.
        this.resetMessage()
        break
      case 'message_start': {
        const message = record(event.message)
        if (message?.role === 'assistant') this.resetMessage()
        break
      }
      case 'message_update': {
        this.onMessageUpdate(event)
        break
      }
      case 'tool_execution_start': {
        const tool = toolEvent(event)
        this.emit({ type: 'tool_start', id: tool.id, name: tool.name, args: tool.args })
        break
      }
      case 'tool_execution_end': {
        const tool = toolEvent(event)
        const ok = event.isError !== true && event.error === undefined
        this.emit({
          type: 'tool_end',
          id: tool.id,
          name: tool.name,
          ok,
          output: toolOutput(event),
        })
        break
      }
      case 'turn_end': {
        this.onTurnEnd(event)
        break
      }
      case 'agent_end': {
        const error = eventError(event)
        this.finish(error === undefined ? { type: 'agent_end' } : { type: 'agent_end', error })
        break
      }
      default:
        break
    }
  }

  private resetMessage(): void {
    this.blocks.clear()
    this.message = ''
  }

  /** Stream one assistant text block: `text_delta` carries the piece, `text_end` the whole block. */
  private onMessageUpdate(event: PiSessionEvent): void {
    const update = assistantUpdate(event)
    if (update === undefined) return
    const index = typeof update.contentIndex === 'number' ? update.contentIndex : 0
    if (update.type === 'text_start') {
      this.blocks.set(index, { streamed: '' })
      return
    }
    if (update.type === 'text_delta') {
      const delta = typeof update.delta === 'string' ? update.delta : ''
      if (delta === '') return
      const block = this.blocks.get(index) ?? { streamed: '' }
      block.streamed += delta
      this.blocks.set(index, block)
      this.message += delta
      this.emitText(delta)
      return
    }
    if (update.type === 'text_end') {
      const content = typeof update.content === 'string' ? update.content : ''
      const streamed = this.blocks.get(index)?.streamed ?? ''
      if (content === streamed) return
      // The provider sent the block without deltas: deliver what is missing.
      const tail = content.startsWith(streamed) ? content.slice(streamed.length) : content
      if (tail === '') return
      this.blocks.set(index, { streamed: content })
      this.message += tail
      this.emitText(tail)
    }
  }

  /**
   * The turn ended: deliver its message text when nothing was streamed for it.
   *
   * Pi streams the text of every assistant message, but a provider without
   * `message_update` events only shows up in the `turn_end` message.
   */
  private onTurnEnd(event: PiSessionEvent): void {
    const final = messageText(event)
    if (final === '') return
    if (this.message === '') {
      this.message = final
      this.emitText(final)
      return
    }
    if (final === this.message) return
    if (final.startsWith(this.message)) {
      const tail = final.slice(this.message.length)
      this.message = final
      this.emitText(tail)
      return
    }
    // The turn message contradicts the stream: deliver it whole, the text was never delivered.
    this.message = final
    this.emitText(final)
  }

  private emitText(text: string): void {
    this.emit({ type: 'text_delta', text })
  }
}
