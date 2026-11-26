import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AgentApiError,
  abortAgentSession,
  agentErrorHint,
  agentEventsUrl,
  createAgentSession,
  listAgentSessions,
  promptAgentSession,
} from './agent-api'

const VIEW = {
  id: 's-1',
  mode: 'assist' as const,
  status: 'idle' as const,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

function okResponse(body: unknown) {
  return { ok: true, json: async () => body }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('agent api', () => {
  it('creates a session with a JSON body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse(VIEW))
    vi.stubGlobal('fetch', fetchMock)

    const view = await createAgentSession({ mode: 'book' })
    expect(view.id).toBe('s-1')
    expect(fetchMock).toHaveBeenCalledWith('/api/agent/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'book' }),
    })
  })

  it('posts a prompt and an abort to the session routes', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse({ ...VIEW, status: 'running' }))
    vi.stubGlobal('fetch', fetchMock)

    await promptAgentSession('s/1', 'hello')
    expect(fetchMock).toHaveBeenLastCalledWith('/api/agent/sessions/s%2F1/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'hello' }),
    })

    await abortAgentSession('s/1')
    expect(fetchMock).toHaveBeenLastCalledWith('/api/agent/sessions/s%2F1/abort', {
      method: 'POST',
    })
  })

  it('lists live sessions with a GET', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse([VIEW]))
    vi.stubGlobal('fetch', fetchMock)

    await expect(listAgentSessions()).resolves.toEqual([VIEW])
    expect(fetchMock).toHaveBeenCalledWith('/api/agent/sessions', undefined)
  })

  it('throws AgentApiError with the status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }))
    await expect(createAgentSession()).rejects.toBeInstanceOf(AgentApiError)
    await expect(createAgentSession()).rejects.toMatchObject({ status: 403 })
  })

  it('maps 403 and 503 to a hint and everything else to null', () => {
    expect(agentErrorHint(403)).toContain('MT_AGENT_WEB=0')
    expect(agentErrorHint(503)).toContain('unavailable')
    expect(agentErrorHint(500)).toBeNull()
    expect(agentErrorHint(404)).toBeNull()
  })

  it('builds the SSE url with an optional replay cursor', () => {
    expect(agentEventsUrl('s-1')).toBe('/api/agent/sessions/s-1/events')
    expect(agentEventsUrl('s-1', 7)).toBe('/api/agent/sessions/s-1/events?lastEventId=7')
  })
})
