import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { doctorCommand } from '../../src/commands/doctor.js'

vi.mock('@mt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mt/core')>()
  return {
    ...actual,
    importPipelineModule: vi.fn(
      async (filePath: string) => (await import(filePath)) as Record<string, unknown>,
    ),
  }
})

const ENV_KEYS = [
  'MT_LLM_TOOL',
  'MT_LLM_MODEL',
  'MT_LLM_USE',
  'MT_OLLAMA_URL',
  'MT_OLLAMA_MODEL',
  'MT_CANDIDATES_JSON',
  'MT_SECRETS',
  'MT_ROUTER_URL',
  'MT_VAULT',
] as const

function pipeline(id: string) {
  return { id, steps: [] }
}

function processOf(pipelines: Array<ReturnType<typeof pipeline>>) {
  return { kind: 'process', id: 'phase', pipelines, run: async () => undefined }
}

describe('doctor command', () => {
  let testDir: string
  let originalCwd: string
  let savedEnv: Record<string, string | undefined>
  let mockedFiles: string[]

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-doctor-test-'))
    originalCwd = process.cwd()
    process.chdir(testDir)
    savedEnv = {}
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    mockedFiles = []
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`EXIT ${code}`)
    })
  })

  afterEach(async () => {
    process.chdir(originalCwd)
    for (const key of ENV_KEYS) {
      const value = savedEnv[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    for (const file of mockedFiles) vi.doUnmock(file)
    await rm(testDir, { recursive: true, force: true })
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function writeConfig(config: unknown): Promise<void> {
    await writeFile(join(testDir, 'mt.json'), JSON.stringify(config), 'utf-8')
  }

  async function writeModule(file: string, exportsValue: Record<string, unknown>): Promise<string> {
    const path = join(testDir, 'pipelines', file)
    await mkdir(join(testDir, 'pipelines'), { recursive: true })
    await writeFile(path, 'export default {}', 'utf-8')
    vi.doMock(path, () => exportsValue)
    mockedFiles.push(path)
    return path
  }

  async function run(args: string[] = []): Promise<string> {
    await doctorCommand(args)
    return output()
  }

  function output(): string {
    return vi
      .mocked(console.log)
      .mock.calls.map((call) => String(call[0]))
      .join('\n')
  }

  it(
    'lists every stage and model with the mock backend and no network call',
    { timeout: 30_000 },
    async () => {
      const a = pipeline('a')
      const b = pipeline('b')
      await writeConfig({
        pipelines: ['./pipelines/phase.ts'],
        settings: { 'llm.tool': 'mock', 'llm.model.a': 'small-model' },
      })
      await writeModule('phase.ts', { a, b, default: processOf([a, b]) })
      const fetch = vi.fn(() => {
        throw new Error('network call in a no-probe run')
      })
      vi.stubGlobal('fetch', fetch)

      const text = await run()

      expect(fetch).not.toHaveBeenCalled()
      expect(text).toContain('backend: mock / mock')
      expect(text).toContain('ok   stage a')
      expect(text).toContain('model=small-model')
      expect(text).toContain('ok   stage b')
      expect(text).toContain('0 fail')
    },
  )

  it('emits a versioned JSON document', async () => {
    const a = pipeline('a')
    await writeConfig({
      pipelines: ['./pipelines/phase.ts'],
      settings: { 'llm.tool': 'mock' },
    })
    await writeModule('phase.ts', { a, default: processOf([a]) })

    await run(['--json'])
    const document = JSON.parse(String(vi.mocked(console.log).mock.calls[0]?.[0])) as {
      schemaVersion: number
      command: string
      stages: Array<{ name: string }>
      counts: { fail: number }
      checks: Array<{ id: string; status: string }>
    }

    expect(document.schemaVersion).toBe(1)
    expect(document.command).toBe('mt doctor')
    expect(document.stages.map((stage) => stage.name)).toEqual(['a'])
    expect(document.counts.fail).toBe(0)
    expect(document.checks.some((entry) => entry.id === 'config' && entry.status === 'ok')).toBe(
      true,
    )
  })

  it('fails on a malformed mt.json', async () => {
    await writeFile(join(testDir, 'mt.json'), '{ not json', 'utf-8')

    await expect(run()).rejects.toThrow('EXIT 1')
    expect(output()).toContain('fail config')
    expect(output()).toContain('Invalid mt.json')
  })

  it('fails every probed stage when the backend refuses the connection', async () => {
    process.env.MT_LLM_TOOL = 'router'
    process.env.MT_LLM_MODEL = 'some/model:free'
    const a = pipeline('a')
    await writeConfig({
      pipelines: ['./pipelines/phase.ts'],
      settings: { 'llm.tool': 'router' },
    })
    await writeModule('phase.ts', { a, default: processOf([a]) })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed (ECONNREFUSED)')
      }),
    )

    await expect(run(['--probe'])).rejects.toThrow('EXIT 1')
    const text = output()
    expect(text).toContain('fail probe a')
    expect(text).toContain('ECONNREFUSED')
  })

  it('reports a missing model as a failed probe', async () => {
    process.env.MT_LLM_TOOL = 'ollama'
    process.env.MT_LLM_MODEL = 'missing-model'
    const a = pipeline('a')
    await writeConfig({
      pipelines: ['./pipelines/phase.ts'],
      settings: { 'llm.tool': 'ollama' },
    })
    await writeModule('phase.ts', { a, default: processOf([a]) })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 404,
        text: async () => '{"error":"model missing-model not found"}',
      })),
    )

    await expect(run(['--probe'])).rejects.toThrow('EXIT 1')
    const text = output()
    expect(text).toContain('model=missing-model')
    expect(text).toContain('fail probe a')
    expect(text).toContain('HTTP 404')
  })

  it('fails an unresolved secrets: ref without printing the secret', async () => {
    process.env.MT_LLM_TOOL = 'router'
    process.env.MT_SECRETS = 'false'
    process.env.MT_VAULT = join(testDir, '.mt', 'vault.json')
    await mkdir(join(testDir, '.mt'), { recursive: true })
    await writeFile(
      join(testDir, '.mt', 'vault.json'),
      JSON.stringify({
        version: 1,
        entries: {
          broken: { provider: 'router', baseUrl: 'http://router', apiKey: 'secrets:missing' },
        },
      }),
      'utf-8',
    )
    await writeConfig({
      pipelines: [],
      settings: { 'llm.tool': 'router', 'llm.use': 'vault://broken' },
    })

    await expect(run()).rejects.toThrow('EXIT 1')
    const text = output()
    expect(text).toContain('fail vault-ref')
    expect(text).toContain('unresolved secret ref')
    expect(text).not.toContain('sk-')
  })
})
