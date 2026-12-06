import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AgentConfigError, resolveAgentConfig } from './config.js'

let dir: string
let vaultPath: string

async function writeVault(entries: Record<string, unknown>): Promise<void> {
  await mkdir(join(dir, '.mt'), { recursive: true })
  await writeFile(join(dir, '.mt', 'vault.json'), JSON.stringify({ version: 1, entries }), 'utf-8')
}

const OLLAMA = {
  provider: 'ollama',
  baseUrl: 'http://localhost:11434/v1',
  models: ['m1', 'm2'],
  defaultModel: 'm1',
}

describe('resolveAgentConfig', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-config-'))
    vaultPath = join(dir, '.mt', 'vault.json')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('resolves the "agent" vault entry and its default model', async () => {
    await writeVault({ agent: OLLAMA })
    const config = await resolveAgentConfig({ cwd: dir, env: { MT_VAULT: vaultPath } })
    expect(config.vaultName).toBe('agent')
    expect(config.provider).toBe('ollama')
    expect(config.model.id).toBe('m1')
    expect(config.model.api).toBe('openai-completions')
    expect(config.baseUrl).toBe('http://localhost:11434/v1')
    expect(config.dummyApiKey).toBe(true)
  })

  it('honours MT_AGENT_VAULT and MT_AGENT_MODEL', async () => {
    await writeVault({ book: { ...OLLAMA, defaultModel: 'm2' } })
    const config = await resolveAgentConfig({
      cwd: dir,
      env: { MT_VAULT: vaultPath, MT_AGENT_VAULT: 'book', MT_AGENT_MODEL: 'm1' },
    })
    expect(config.vaultName).toBe('book')
    expect(config.model.id).toBe('m1')
  })

  it('lets explicit options win and rejects models outside the entry list', async () => {
    await writeVault({ agent: OLLAMA })
    const config = await resolveAgentConfig({
      cwd: dir,
      model: 'm2',
      env: { MT_VAULT: vaultPath, MT_AGENT_MODEL: 'm1' },
    })
    expect(config.model.id).toBe('m2')
    await expect(
      resolveAgentConfig({ cwd: dir, model: 'other', env: { MT_VAULT: vaultPath } }),
    ).rejects.toThrow(/not listed/)
  })

  it('fails with a clear message when the entry is missing', async () => {
    await writeVault({ other: OLLAMA })
    await expect(resolveAgentConfig({ cwd: dir, env: { MT_VAULT: vaultPath } })).rejects.toThrow(
      /No vault entry "agent".*MT_AGENT_VAULT/,
    )
  })

  it('requires a baseUrl for a custom endpoint', async () => {
    await writeVault({ agent: { provider: 'custom', defaultModel: 'm1' } })
    await expect(resolveAgentConfig({ cwd: dir, env: { MT_VAULT: vaultPath } })).rejects.toThrow(
      /no baseUrl/,
    )
  })

  it('passes a configured api key through and only treats a missing key as dummy', async () => {
    await writeVault({ agent: { ...OLLAMA, apiKey: 'vlt:agent-key' } })
    const config = await resolveAgentConfig({ cwd: dir, env: { MT_VAULT: vaultPath } })
    expect(config.apiKey).toBe('vlt:agent-key')
    expect(config.dummyApiKey).toBe(false)
  })

  it('ignores an unrelated entry whose secrets ref cannot be resolved', async () => {
    await writeVault({
      'openrouter-loop': { provider: 'openrouter', apiKey: 'secrets:missing' },
      agent: OLLAMA,
    })
    const env = { MT_VAULT: vaultPath, MT_SECRETS_PATH: join(dir, 'no-store.json') }
    const config = await resolveAgentConfig({ cwd: dir, env })
    expect(config.vaultName).toBe('agent')
    expect(config.dummyApiKey).toBe(true)
  })

  it('reports the agent entry itself as a config error when its secrets store is absent', async () => {
    await writeVault({ agent: { ...OLLAMA, apiKey: 'secrets:missing' } })
    const env = { MT_VAULT: vaultPath, MT_SECRETS_PATH: join(dir, 'no-store.json') }
    await expect(resolveAgentConfig({ cwd: dir, env })).rejects.toThrow(AgentConfigError)
    await expect(resolveAgentConfig({ cwd: dir, env })).rejects.toThrow(/mt vault secrets-add/)
  })

  it('rejects the agent entry when its key is plaintext', async () => {
    await writeVault({ agent: { ...OLLAMA, apiKey: 'sk-live-plaintext' } })
    const err = (await resolveAgentConfig({ cwd: dir, env: { MT_VAULT: vaultPath } }).catch(
      (error: Error) => error,
    )) as Error
    expect(err).toBeInstanceOf(AgentConfigError)
    expect(err.message).toContain('plaintext apiKey')
    expect(err.message).not.toContain('sk-live-plaintext')
  })
})
