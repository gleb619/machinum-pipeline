import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function startProject(files: Record<string, string>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-info-'))
  for (const [path, contents] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
  }
  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, handle }
}

const RUNNING_STATE = JSON.stringify({
  runId: 'run-a',
  pipelineId: 'pipelines/one.ts',
  state: 'running',
  startedAt: '2026-11-24T10:00:00.000Z',
  updatedAt: '2026-11-24T10:05:00.000Z',
})

const DONE_STATE = JSON.stringify({
  runId: 'run-b',
  pipelineId: 'pipelines/one.ts',
  state: 'done',
  startedAt: '2026-11-24T09:00:00.000Z',
  updatedAt: '2026-11-24T09:01:00.000Z',
})

describe('GET /api/info', () => {
  it('returns the mt info document with masked config, state sizes and recent runs', async () => {
    const { handle } = await startProject({
      'mt.json': JSON.stringify({
        project: { name: 'demo-project' },
        imports: ['./mt.extra.json'],
        pipelines: ['pipelines/one.ts'],
        secrets: {
          envFile: 'config/credentials.txt',
          apiKey: 'sk-live-should-never-leak',
        },
      }),
      'mt.extra.json': JSON.stringify({ settings: { ui: { mode: 'split' } } }),
      'pipelines/one.ts': 'export default {}\n',
      'config/credentials.txt': 'placeholder\n',
      '.mt/cache/entry.json': '{}',
      '.mt/runs/run-a/state.json': RUNNING_STATE,
      '.mt/runs/run-b/state.json': DONE_STATE,
    })

    const response = await fetch(`${handle.url}/api/info`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      schemaVersion: number
      project: { name: string; root: string; configExists: boolean; imports: string[] }
      config: {
        project: { name: string }
        settings: { ui: { mode: string } }
        secrets: { envFile: string; apiKey: string }
      }
      state: {
        exists: boolean
        totalBytes: number
        entries: Array<{ name: string; type: string; bytes: number }>
        runs: { total: number; byState: Record<string, number>; latest: { runId: string } | null }
        runList: Array<{ runId: string; state: string; durationMs: number }>
      }
      secrets: {
        envFile: string
        envFilePresent: boolean
        vaultPresent: boolean
        masterKey: 'project' | 'user' | 'default'
      }
      runtime: { node: string; platform: string; arch: string }
      warnings: string[]
    }

    expect(body.schemaVersion).toBe(1)
    expect(body.project.name).toBe('demo-project')
    expect(body.project.configExists).toBe(true)
    expect(body.project.imports).toEqual(['./mt.extra.json'])
    expect(body.config.project.name).toBe('demo-project')
    // Imports are merged, then credential values are masked.
    expect(body.config.settings.ui.mode).toBe('split')
    expect(body.config.secrets.apiKey).toBe('***')
    expect(body.config.secrets.envFile).toBe('config/credentials.txt')
    expect(JSON.stringify(body)).not.toContain('sk-live-should-never-leak')

    expect(body.state.exists).toBe(true)
    expect(body.state.totalBytes).toBeGreaterThan(0)
    expect(body.state.entries.map((entry) => entry.name)).toContain('runs')
    expect(body.state.entries.map((entry) => entry.name)).toContain('cache')
    expect(body.state.entries.find((entry) => entry.name === 'runs')?.type).toBe('dir')

    expect(body.state.runs.total).toBe(2)
    expect(body.state.runs.byState).toEqual({ running: 1, done: 1 })
    expect(body.state.runs.latest?.runId).toBe('run-a')
    expect(body.state.runList.map((run) => run.runId)).toEqual(['run-a', 'run-b'])
    expect(body.state.runList[1]?.durationMs).toBe(60_000)

    expect(body.secrets.envFilePresent).toBe(true)
    expect(body.secrets.vaultPresent).toBe(false)
    expect(['project', 'user', 'default']).toContain(body.secrets.masterKey)
    expect(typeof body.runtime.node).toBe('string')
    expect(typeof body.runtime.platform).toBe('string')
    expect(body.warnings).toEqual([])
  })

  it('surfaces a malformed mt.json as a 500 instead of inventing a document', async () => {
    const { root, handle } = await startProject({ 'mt.json': JSON.stringify({}) })
    await writeFile(join(root, 'mt.json'), '{ not json')

    const response = await fetch(`${handle.url}/api/info`)
    expect(response.status).toBe(500)
    const body = (await response.json()) as { error?: string }
    expect(body.error).toContain('invalid or unreadable mt.json')
  })
})
