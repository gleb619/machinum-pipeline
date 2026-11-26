import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import {
  type AgentEvent,
  type AgentRuntime,
  resetAgentSessions,
  setAgentRuntimeFactory,
} from '../../server/utils/agent-sessions.js'

class FakeRuntime implements AgentRuntime {
  aborted = false
  disposed = false
  prompts: string[] = []
  private release: (() => void) | undefined

  async prompt(text: string, onEvent: (event: AgentEvent) => void): Promise<void> {
    this.prompts.push(text)
    onEvent({ type: 'agent_start' })
    onEvent({ type: 'text_delta', text: `echo: ${text}` })
    onEvent({ type: 'agent_end' })
  }

  abort(): void {
    this.aborted = true
    this.release?.()
  }

  dispose(): void {
    this.disposed = true
    this.release?.()
  }

  /** A turn that parks until `abort()` — mirrors a long model call. */
  async slowPrompt(text: string, onEvent: (event: AgentEvent) => void): Promise<void> {
    this.prompts.push(text)
    onEvent({ type: 'agent_start' })
    onEvent({ type: 'text_delta', text: 'partial' })
    await new Promise<void>((resolve) => {
      this.release = resolve
    })
    onEvent({ type: 'agent_end' })
  }
}

async function createSession(
  handle: BackendHandle,
  body: Record<string, unknown> = {},
): Promise<{ id: string; mode: string; status: string }> {
  const res = await fetch(`${handle.url}/api/agent/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  expect(res.status).toBe(200)
  return (await res.json()) as { id: string; mode: string; status: string }
}

async function prompt(handle: BackendHandle, id: string, text: string): Promise<Response> {
  return fetch(`${handle.url}/api/agent/sessions/${id}/prompt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  })
}

function sseEventTypes(body: string): string[] {
  return [...body.matchAll(/^event: (.+)$/gm)]
    .map((match) => match[1] as string)
    .filter((type) => type !== 'end')
}

describe('agent API enabled (MT_AGENT_WEB=1, T394)', () => {
  let dir: string
  let handle: BackendHandle
  let previousToken: string | undefined

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-api-'))
    previousToken = process.env.MT_SERVE_TOKEN
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    process.env.MT_AGENT_WEB = '1'
    setAgentRuntimeFactory(async () => new FakeRuntime())
    handle = await startBackend({
      port: 0,
      host: '127.0.0.1',
      router: false,
      projectRoot: dir,
    })
  })

  afterAll(async () => {
    await handle.close()
    setAgentRuntimeFactory()
    resetAgentSessions()
    Reflect.deleteProperty(process.env, 'MT_AGENT_WEB')
    if (previousToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    else process.env.MT_SERVE_TOKEN = previousToken
    await rm(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    resetAgentSessions()
    setAgentRuntimeFactory(async () => new FakeRuntime())
  })

  it('creates a session with the requested mode and returns its id', async () => {
    const session = await createSession(handle, { mode: 'book', model: 'test-model' })
    expect(session).toMatchObject({ mode: 'book', status: 'idle' })
    expect(session.id).toBeTruthy()
  })

  it('rejects an unknown mode and a blank prompt', async () => {
    const badMode = await fetch(`${handle.url}/api/agent/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'nope' }),
    })
    expect(badMode.status).toBe(400)

    const session = await createSession(handle)
    expect((await prompt(handle, session.id, '   ')).status).toBe(400)
  })

  it('streams agent_start -> text_delta -> agent_end in order over SSE', async () => {
    const session = await createSession(handle)
    const started = await prompt(handle, session.id, 'hello')
    expect(started.status).toBe(200)
    expect((await started.json()) as { status: string }).toMatchObject({ status: 'running' })

    const stream = await fetch(`${handle.url}/api/agent/sessions/${session.id}/events`)
    expect(stream.status).toBe(200)
    expect(stream.headers.get('content-type')).toContain('text/event-stream')
    const body = await stream.text()

    expect(sseEventTypes(body)).toEqual(['agent_start', 'text_delta', 'agent_end'])
    expect(body).toContain('"text":"echo: hello"')
    expect(body).toContain('event: end')
  })

  it('answers 409 while a turn is already running', async () => {
    const runtime = new FakeRuntime()
    runtime.prompt = (text, onEvent) => runtime.slowPrompt(text, onEvent)
    setAgentRuntimeFactory(async () => runtime)

    const session = await createSession(handle)
    expect((await prompt(handle, session.id, 'first')).status).toBe(200)
    expect((await prompt(handle, session.id, 'second')).status).toBe(409)

    await fetch(`${handle.url}/api/agent/sessions/${session.id}/abort`, { method: 'POST' })
  })

  it('replays only events after Last-Event-ID', async () => {
    const session = await createSession(handle)
    await prompt(handle, session.id, 'resume')

    const full = await (await fetch(`${handle.url}/api/agent/sessions/${session.id}/events`)).text()
    expect(full).toContain('"text":"echo: resume"')

    const resumed = await fetch(`${handle.url}/api/agent/sessions/${session.id}/events`, {
      headers: { 'Last-Event-ID': '1' },
    })
    const text = await resumed.text()
    expect(text).not.toContain('event: agent_start')
    expect(text).toContain('event: text_delta')
    expect(text).toContain('event: agent_end')
  })

  it('aborts the active turn and ends the stream', async () => {
    const runtime = new FakeRuntime()
    runtime.prompt = (text, onEvent) => runtime.slowPrompt(text, onEvent)
    setAgentRuntimeFactory(async () => runtime)

    const session = await createSession(handle)
    await prompt(handle, session.id, 'long')

    const abort = await fetch(`${handle.url}/api/agent/sessions/${session.id}/abort`, {
      method: 'POST',
    })
    expect(abort.status).toBe(200)
    expect(runtime.aborted).toBe(true)

    const stream = await fetch(`${handle.url}/api/agent/sessions/${session.id}/events`, {
      signal: AbortSignal.timeout(3_000),
    })
    const body = await stream.text()
    expect(body).toContain('"error":"aborted"')
    expect(body).toContain('event: end')
  })

  it('lists live sessions newest first', async () => {
    const empty = await fetch(`${handle.url}/api/agent/sessions`)
    expect(empty.status).toBe(200)
    expect(await empty.json()).toEqual([])

    const first = await createSession(handle)
    const second = await createSession(handle, { mode: 'book' })

    const res = await fetch(`${handle.url}/api/agent/sessions`)
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{ id: string; mode: string; status: string }>
    expect(list.map((session) => session.id)).toEqual([second.id, first.id])
    expect(list[0]).toMatchObject({ mode: 'book', status: 'idle' })
    expect(list.map((session) => Object.keys(session).sort())).toEqual([
      ['createdAt', 'id', 'mode', 'status', 'updatedAt'],
      ['createdAt', 'id', 'mode', 'status', 'updatedAt'],
    ])
  })

  it('answers 404 for an unknown session and 400 for an invalid id', async () => {
    expect((await fetch(`${handle.url}/api/agent/sessions/nope/events`)).status).toBe(404)
    expect((await fetch(`${handle.url}/api/agent/sessions/${'x'.repeat(200)}/events`)).status).toBe(
      400,
    )
  })
})

describe('agent API disabled (MT_AGENT_WEB=0)', () => {
  let dir: string
  let handle: BackendHandle
  let previousToken: string | undefined
  let previousWeb: string | undefined

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-off-'))
    previousToken = process.env.MT_SERVE_TOKEN
    previousWeb = process.env.MT_AGENT_WEB
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    process.env.MT_AGENT_WEB = '0'
    setAgentRuntimeFactory(async () => new FakeRuntime())
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterEach(async () => {
    await handle.close()
    setAgentRuntimeFactory()
    resetAgentSessions()
    if (previousToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    else process.env.MT_SERVE_TOKEN = previousToken
    if (previousWeb === undefined) Reflect.deleteProperty(process.env, 'MT_AGENT_WEB')
    else process.env.MT_AGENT_WEB = previousWeb
    await rm(dir, { recursive: true, force: true })
  })

  it('answers 403 on every /api/agent route', async () => {
    const created = await fetch(`${handle.url}/api/agent/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(created.status).toBe(403)
    expect(await created.text()).toContain('MT_AGENT_WEB')

    expect((await fetch(`${handle.url}/api/agent/sessions`)).status).toBe(403)
    for (const path of ['/api/agent/sessions/x/events']) {
      expect((await fetch(`${handle.url}${path}`)).status).toBe(403)
    }
    expect((await prompt(handle, 'x', 'hi')).status).toBe(403)
    expect(
      (await fetch(`${handle.url}/api/agent/sessions/x/abort`, { method: 'POST' })).status,
    ).toBe(403)
  })
})

describe('agent API default-on (no MT_AGENT_WEB)', () => {
  let dir: string
  let handle: BackendHandle
  let previousToken: string | undefined
  let previousWeb: string | undefined

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-default-'))
    previousToken = process.env.MT_SERVE_TOKEN
    previousWeb = process.env.MT_AGENT_WEB
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    Reflect.deleteProperty(process.env, 'MT_AGENT_WEB')
    setAgentRuntimeFactory(async () => new FakeRuntime())
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle.close()
    setAgentRuntimeFactory()
    resetAgentSessions()
    if (previousToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    else process.env.MT_SERVE_TOKEN = previousToken
    if (previousWeb === undefined) Reflect.deleteProperty(process.env, 'MT_AGENT_WEB')
    else process.env.MT_AGENT_WEB = previousWeb
    await rm(dir, { recursive: true, force: true })
  })

  it('serves the agent routes without any opt-in env var', async () => {
    expect(await (await fetch(`${handle.url}/api/agent/sessions`)).json()).toEqual([])
    const session = await createSession(handle)
    expect(session).toMatchObject({ mode: 'assist', status: 'idle' })
  })
})

describe('agent session lifetime', () => {
  let dir: string
  let handle: BackendHandle
  let previousToken: string | undefined

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-idle-'))
    previousToken = process.env.MT_SERVE_TOKEN
    Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    process.env.MT_AGENT_WEB = '1'
    process.env.MT_AGENT_IDLE_MS = '50'
    setAgentRuntimeFactory(async () => new FakeRuntime())
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle.close()
    setAgentRuntimeFactory()
    resetAgentSessions()
    Reflect.deleteProperty(process.env, 'MT_AGENT_WEB')
    Reflect.deleteProperty(process.env, 'MT_AGENT_IDLE_MS')
    if (previousToken === undefined) Reflect.deleteProperty(process.env, 'MT_SERVE_TOKEN')
    else process.env.MT_SERVE_TOKEN = previousToken
    await rm(dir, { recursive: true, force: true })
  })

  it('disposes an idle session, so its stream answers 404', async () => {
    const session = await createSession(handle)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect((await fetch(`${handle.url}/api/agent/sessions/${session.id}/events`)).status).toBe(404)
  })
})
