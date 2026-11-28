import { randomUUID } from 'node:crypto'
import { createError } from 'h3'

/**
 * In-memory agent sessions behind `/api/agent/*` (T394).
 *
 * The contract mirrors `docs/plans/pi-agent-integration.md`; it will move to
 * `@mt/core`'s `agent` module with T391. Until then the webui owns the shape and loads the
 * runtime through `@mt/core`'s `createAgentRuntime` when it exists, so swapping the import
 * later changes one function. Tests inject a fake runtime.
 */

export type AgentMode = 'assist' | 'book'

export type AgentEvent =
  | { type: 'agent_start' }
  | { type: 'text_delta'; text: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; output: string }
  | { type: 'agent_end'; error?: string }

export interface AgentRuntime {
  prompt(text: string, onEvent: (event: AgentEvent) => void): Promise<void>
  abort(): void
  dispose(): void
}

export interface AgentRuntimeOptions {
  cwd: string
  mode: AgentMode
  vaultName?: string
  model?: string
}

export type AgentRuntimeFactory = (options: AgentRuntimeOptions) => Promise<AgentRuntime>

export type AgentSessionStatus = 'idle' | 'running'

/** A buffered event plus its monotonic id, replayed through SSE `Last-Event-ID`. */
export interface SequencedAgentEvent {
  id: number
  event: AgentEvent
}

export interface AgentSessionView {
  id: string
  mode: AgentMode
  status: AgentSessionStatus
  createdAt: string
  updatedAt: string
}

/** Default idle budget: an unused session releases its runtime and disappears. */
export const AGENT_SESSION_IDLE_MS = 600_000
export const AGENT_SSE_HEARTBEAT_MS = 25_000
/** Buffered events kept for replay; older ones fall off the front. */
export const AGENT_EVENT_BUFFER = 500

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

interface Subscriber {
  onEvent: (entry: SequencedAgentEvent) => void
  onClose: () => void
}

interface Session {
  view: AgentSessionView
  /** Creation order; the history list is newest-first. */
  seq: number
  runtime: AgentRuntime
  events: SequencedAgentEvent[]
  nextId: number
  subscribers: Set<Subscriber>
  idleTimer: NodeJS.Timeout | undefined
  turnActive: boolean
  turnEnded: boolean
}

const sessions = new Map<string, Session>()
let nextSeq = 0

function numberFromEnv(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

/**
 * The agent API is **on by default**; `MT_AGENT_WEB=0` (or `false`) is the only opt-out.
 * `MT_AGENT_WEB=1` stays accepted for explicit compose files and older scripts.
 */
export function agentWebEnabled(): boolean {
  const raw = process.env.MT_AGENT_WEB?.trim().toLowerCase()
  return raw !== '0' && raw !== 'false'
}

export function assertAgentWebEnabled(): void {
  if (!agentWebEnabled()) {
    throw createError({
      statusCode: 403,
      statusMessage:
        'Agent API disabled by MT_AGENT_WEB=0; unset it or set MT_AGENT_WEB=1 to enable it',
    })
  }
}

export function agentIdleMs(): number {
  return numberFromEnv('MT_AGENT_IDLE_MS', AGENT_SESSION_IDLE_MS)
}

export function agentSseHeartbeatMs(): number {
  return numberFromEnv('MT_AGENT_SSE_HEARTBEAT_MS', AGENT_SSE_HEARTBEAT_MS)
}

export function isValidAgentSessionId(id: string): boolean {
  return SESSION_ID.test(id)
}

/** Default runtime: `@mt/core`'s `createAgentRuntime` once T391 lands. */
export async function createCoreAgentRuntime(options: AgentRuntimeOptions): Promise<AgentRuntime> {
  const core = (await import('@mt/core')) as unknown as {
    createAgentRuntime?: AgentRuntimeFactory
  }
  if (typeof core.createAgentRuntime !== 'function') {
    throw createError({
      statusCode: 503,
      statusMessage: 'Agent runtime unavailable: @mt/core exports no createAgentRuntime (T391)',
    })
  }
  return core.createAgentRuntime(options)
}

let factory: AgentRuntimeFactory = createCoreAgentRuntime

/** Replace the runtime factory (tests use a fake); no argument restores the default. */
export function setAgentRuntimeFactory(next?: AgentRuntimeFactory): void {
  factory = next ?? createCoreAgentRuntime
}

function copyView(session: Session): AgentSessionView {
  return { ...session.view }
}

function touch(session: Session): void {
  session.view.updatedAt = new Date().toISOString()
  if (session.idleTimer !== undefined) clearTimeout(session.idleTimer)
  const timer = setTimeout(() => removeSession(session), agentIdleMs())
  timer.unref()
  session.idleTimer = timer
}

function append(session: Session, event: AgentEvent): void {
  const entry: SequencedAgentEvent = { id: ++session.nextId, event }
  session.events.push(entry)
  if (session.events.length > AGENT_EVENT_BUFFER) {
    session.events.splice(0, session.events.length - AGENT_EVENT_BUFFER)
  }
  session.view.updatedAt = new Date().toISOString()
  for (const subscriber of session.subscribers) {
    try {
      subscriber.onEvent(entry)
    } catch {
      // A broken stream must never abort the turn.
    }
  }
}

function removeSession(session: Session): void {
  if (session.idleTimer !== undefined) {
    clearTimeout(session.idleTimer)
    session.idleTimer = undefined
  }
  sessions.delete(session.view.id)
  try {
    session.runtime.dispose()
  } catch {
    // Disposal is best effort; the session is gone either way.
  }
  for (const subscriber of session.subscribers) {
    try {
      subscriber.onClose()
    } catch {
      // Closing a dead stream is a no-op.
    }
  }
  session.subscribers.clear()
}

function sessionOf(id: string): Session {
  const session = sessions.get(id)
  if (session === undefined) {
    throw createError({ statusCode: 404, statusMessage: `Unknown agent session: ${id}` })
  }
  return session
}

export interface CreateAgentSessionInput {
  cwd: string
  mode?: AgentMode
  model?: string
  vaultName?: string
}

export async function createAgentSession(
  input: CreateAgentSessionInput,
): Promise<AgentSessionView> {
  assertAgentWebEnabled()
  let runtime: AgentRuntime
  try {
    runtime = await factory({
      cwd: input.cwd,
      mode: input.mode ?? 'assist',
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.vaultName === undefined ? {} : { vaultName: input.vaultName }),
    })
  } catch (error) {
    // A vault/endpoint problem is a user configuration error, not a server fault: return the
    // actionable message (including the `mt vault secrets-add` hint) as a 4xx instead of a 500.
    if (error instanceof Error && error.name === 'AgentConfigError') {
      throw createError({ statusCode: 400, statusMessage: error.message })
    }
    throw error
  }
  const now = new Date().toISOString()
  const session: Session = {
    view: {
      id: randomUUID(),
      mode: input.mode ?? 'assist',
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    },
    seq: ++nextSeq,
    runtime,
    events: [],
    nextId: 0,
    subscribers: new Set(),
    idleTimer: undefined,
    turnActive: false,
    turnEnded: false,
  }
  sessions.set(session.view.id, session)
  touch(session)
  return copyView(session)
}

/** Live sessions, newest first — the chat drawer's history list. */
export function listAgentSessions(): AgentSessionView[] {
  assertAgentWebEnabled()
  return [...sessions.values()]
    .sort((left, right) => right.seq - left.seq)
    .map((session) => copyView(session))
}

export function getAgentSession(id: string): AgentSessionView {
  return copyView(sessionOf(id))
}

/**
 * Run one turn in the background so the SSE stream can deliver events as they happen.
 * Returns as soon as the turn is accepted; a second prompt while running is a 409.
 */
export function promptAgentSession(id: string, text: string): AgentSessionView {
  assertAgentWebEnabled()
  const session = sessionOf(id)
  if (session.turnActive) {
    throw createError({ statusCode: 409, statusMessage: 'Agent turn already running' })
  }
  session.turnActive = true
  session.turnEnded = false
  session.view.status = 'running'
  touch(session)

  const onEvent = (event: AgentEvent): void => {
    if (session.turnEnded) return
    if (event.type === 'agent_end') session.turnEnded = true
    append(session, event)
  }

  void session.runtime
    .prompt(text, onEvent)
    .catch((error: unknown) => {
      if (session.turnEnded) return
      session.turnEnded = true
      append(session, {
        type: 'agent_end',
        error: error instanceof Error ? error.message : String(error),
      })
    })
    .finally(() => {
      session.turnActive = false
      session.view.status = 'idle'
      touch(session)
    })

  return copyView(session)
}

export function abortAgentSession(id: string): AgentSessionView {
  assertAgentWebEnabled()
  const session = sessionOf(id)
  session.runtime.abort()
  if (session.turnActive && !session.turnEnded) {
    session.turnEnded = true
    append(session, { type: 'agent_end', error: 'aborted' })
  }
  return copyView(session)
}

export function agentEventsAfter(id: string, afterId: number): SequencedAgentEvent[] {
  return sessionOf(id)
    .events.filter((entry) => entry.id > afterId)
    .map((entry) => ({ ...entry }))
}

/**
 * Subscribe to live events. `onClose` fires when the session is disposed (idle timeout or
 * explicit reset), so an open SSE stream ends instead of hanging on a dead session.
 */
export function subscribeAgentSession(
  id: string,
  onEvent: (entry: SequencedAgentEvent) => void,
  onClose: () => void,
): () => void {
  const session = sessionOf(id)
  const subscriber: Subscriber = { onEvent, onClose }
  session.subscribers.add(subscriber)
  return () => {
    session.subscribers.delete(subscriber)
  }
}

export function disposeAgentSession(id: string): boolean {
  const session = sessions.get(id)
  if (session === undefined) return false
  removeSession(session)
  return true
}

/** Test helper / server shutdown: drop every session and dispose its runtime. */
export function resetAgentSessions(): void {
  for (const session of [...sessions.values()]) removeSession(session)
}
