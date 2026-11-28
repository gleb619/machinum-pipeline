import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveAgentConfig } from '@mt/core'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'
import {
  type AgentEvent,
  type AgentRuntime,
  type AgentRuntimeOptions,
  resetAgentSessions,
  setAgentRuntimeFactory,
} from '../../server/utils/agent-sessions.js'

class FakeRuntime implements AgentRuntime {
  async prompt(_text: string, onEvent: (event: AgentEvent) => void): Promise<void> {
    onEvent({ type: 'agent_end' })
  }

  abort(): void {}

  dispose(): void {}
}

/** The real factory resolves the agent endpoint from the vault before touching Pi. */
async function vaultResolvingFactory(options: AgentRuntimeOptions): Promise<AgentRuntime> {
  await resolveAgentConfig({
    cwd: options.cwd,
    ...(options.vaultName === undefined ? {} : { vaultName: options.vaultName }),
    ...(options.model === undefined ? {} : { model: options.model }),
  })
  return new FakeRuntime()
}

describe('agent session vault resolution', () => {
  let dir: string
  let vaultPath: string
  let handle: BackendHandle
  const saved: Record<string, string | undefined> = {}

  const remember = (key: string): void => {
    if (!(key in saved)) saved[key] = process.env[key]
  }

  const setEnv = (key: string, value: string): void => {
    remember(key)
    process.env[key] = value
  }

  async function writeVault(entries: Record<string, unknown>): Promise<void> {
    await writeFile(vaultPath, JSON.stringify({ version: 1, entries }), 'utf-8')
  }

  async function postSession(): Promise<Response> {
    return fetch(`${handle.url}/api/agent/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'assist' }),
    })
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-vault-'))
    vaultPath = join(dir, 'vault.json')
    setEnv('MT_VAULT', vaultPath)
    // No secrets store exists at this path: an `secrets:` ref can never resolve here.
    setEnv('MT_SECRETS_PATH', join(dir, 'no-store.json'))
    setEnv('MT_AGENT_WEB', '1')
    Reflect.deleteProperty(process.env, 'MT_AGENT_VAULT')
    Reflect.deleteProperty(process.env, 'MT_AGENT_MODEL')
    setAgentRuntimeFactory(vaultResolvingFactory)
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: dir })
  })

  afterAll(async () => {
    await handle.close()
    setAgentRuntimeFactory()
    resetAgentSessions()
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    resetAgentSessions()
  })

  afterEach(() => {
    resetAgentSessions()
  })

  it('ignores an unrelated entry with an unresolvable secrets ref', async () => {
    await writeVault({
      'openrouter-loop': { provider: 'openrouter', apiKey: 'secrets:missing' },
      agent: { provider: 'ollama', baseUrl: 'http://localhost:11434/v1', defaultModel: 'm1' },
    })

    const res = await postSession()
    expect(res.status).toBe(200)
    const body = (await res.json()) as { id?: string }
    expect(body.id).toBeTruthy()
  })

  it('answers 4xx with the secrets-store hint when the agent entry itself is broken', async () => {
    await writeVault({
      agent: {
        provider: 'ollama',
        baseUrl: 'http://localhost:11434/v1',
        defaultModel: 'm1',
        apiKey: 'secrets:missing',
      },
    })

    const res = await postSession()
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(res.status).toBeLessThan(500)
    const body = (await res.json()) as { statusMessage?: string; message?: string }
    const text = `${body.statusMessage ?? ''} ${body.message ?? ''}`
    expect(text).toContain('mt vault secrets-add')
  })
})
