import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import * as core from '../../src/index.js'

let dir: string
let vaultPath: string

describe('agent public API', () => {
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-agent-exports-'))
    vaultPath = join(dir, '.mt', 'vault.json')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('is exported from the core entry point', () => {
    expect(typeof core.createAgentRuntime).toBe('function')
    expect(typeof core.loadPiModules).toBe('function')
    expect(typeof core.resolveAgentConfig).toBe('function')
    expect(typeof core.AgentConfigError).toBe('function')
    expect(typeof core.createAgentTools).toBe('function')
    expect(typeof core.runAgentTool).toBe('function')
    expect(typeof core.buildSystemPrompt).toBe('function')
    expect(core.MT_AGENT_TOOL_NAMES).toEqual([
      'mt_init',
      'mt_run',
      'mt_explain',
      'mt_info',
      'mt_list',
    ])
  })

  it('resolves the vault entry through the public entry point', async () => {
    await mkdir(join(dir, '.mt'), { recursive: true })
    await writeFile(
      vaultPath,
      JSON.stringify({
        version: 1,
        entries: { agent: { provider: 'ollama', defaultModel: 'm1' } },
      }),
      'utf-8',
    )
    const config = await core.resolveAgentConfig({ cwd: dir, env: { MT_VAULT: vaultPath } })
    expect(config.vaultName).toBe('agent')
    expect(config.model.id).toBe('m1')
  })

  it('fails with a clear error when the vault entry is missing', async () => {
    await expect(
      core.resolveAgentConfig({ cwd: dir, env: { MT_VAULT: vaultPath } }),
    ).rejects.toThrow(/No vault entry "agent"/)
  })
})
