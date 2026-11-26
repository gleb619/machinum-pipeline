/**
 * Agent API client (`/api/agent/*`, webui.md §Agent API).
 *
 * Shapes mirror `packages/webui/server/utils/agent-sessions.ts`: one session per chat panel,
 * one background turn per prompt, and an SSE stream of {@link AgentEvent} per session.
 */

export type AgentMode = 'assist' | 'book'

export type AgentEvent =
  | { type: 'agent_start' }
  | { type: 'text_delta'; text: string }
  | { type: 'tool_start'; id: string; name: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; ok: boolean; output: string }
  | { type: 'agent_end'; error?: string }

export interface AgentSessionView {
  id: string
  mode: AgentMode
  status: 'idle' | 'running'
  createdAt: string
  updatedAt: string
}

export interface CreateAgentSessionInput {
  cwd?: string
  mode?: AgentMode
  model?: string
  vaultName?: string
}

/** Non-2xx answer from the agent routes; `status` drives the drawer hint. */
export class AgentApiError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`HTTP ${status}`)
    this.name = 'AgentApiError'
    this.status = status
  }
}

/**
 * The two states the client cannot retry out of: the route is disabled (`MT_AGENT_WEB` off) or
 * the server has no `AgentRuntime`. `null` means "show the raw error instead".
 */
export function agentErrorHint(status: number): string | null {
  if (status === 403) return 'Agent API is off (MT_AGENT_WEB=0). Unset it or set MT_AGENT_WEB=1.'
  if (status === 503) return 'Agent runtime is unavailable on this server.'
  return null
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  if (!res.ok) throw new AgentApiError(res.status)
  return (await res.json()) as T
}

function sessionUrl(id: string, action: 'prompt' | 'abort'): string {
  return `/api/agent/sessions/${encodeURIComponent(id)}/${action}`
}

export async function createAgentSession(
  input: CreateAgentSessionInput = {},
): Promise<AgentSessionView> {
  return requestJson<AgentSessionView>('/api/agent/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

/** Live sessions, newest first — the drawer's history view. */
export async function listAgentSessions(): Promise<AgentSessionView[]> {
  return requestJson<AgentSessionView[]>('/api/agent/sessions')
}

export async function promptAgentSession(id: string, text: string): Promise<AgentSessionView> {
  return requestJson<AgentSessionView>(sessionUrl(id, 'prompt'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
}

export async function abortAgentSession(id: string): Promise<AgentSessionView> {
  return requestJson<AgentSessionView>(sessionUrl(id, 'abort'), { method: 'POST' })
}

/** SSE endpoint; `lastEventId` replays the buffered events that follow it. */
export function agentEventsUrl(id: string, lastEventId = 0): string {
  const base = `/api/agent/sessions/${encodeURIComponent(id)}/events`
  return lastEventId > 0 ? `${base}?lastEventId=${lastEventId}` : base
}
