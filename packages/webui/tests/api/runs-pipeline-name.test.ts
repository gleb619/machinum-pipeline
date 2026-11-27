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

/** Serve a throwaway project with hand-written run records (no pipeline is imported). */
async function startProject(runs: Record<string, unknown>): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-runs-pipeline-'))
  await writeFile(join(root, 'mt.json'), JSON.stringify({ project: { name: 'runs-pipeline' } }))
  for (const [id, state] of Object.entries(runs)) {
    const dir = join(root, '.mt', 'runs', id)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'state.json'), JSON.stringify(state))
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

function state(runId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    runId,
    pipelineId: 'pipe03-tool-chain',
    state: 'done',
    startedAt: '2026-11-24T10:00:00.000Z',
    updatedAt: '2026-11-24T10:01:00.000Z',
    checkpoint: { stepId: 'root', state: 'done' },
    contextRef: '',
    ...extra,
  }
}

describe('GET /api/runs pipeline label', () => {
  it('labels a run by its pipeline file basename and keeps the full path for the tooltip', async () => {
    const { handle } = await startProject({
      'run-file': state('run-file', {
        pipelineFile: 'pipelines/pipe03-tools-multitool.ts',
        pipelineName: 'pipe03-tool-chain',
        family: 'cbf43926',
      }),
    })

    const res = await fetch(`${handle.url}/api/runs`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as Array<Record<string, unknown>>
    const item = body.find((entry) => entry.id === 'run-file')
    expect(item).toMatchObject({
      id: 'run-file',
      state: 'done',
      started: '2026-11-24T10:00:00.000Z',
      pipelineName: 'pipe03-tools-multitool.ts',
      pipelineFile: 'pipelines/pipe03-tools-multitool.ts',
      family: 'cbf43926',
    })
  })

  it('falls back to the export name, then the pipeline id, for older records', async () => {
    const { handle } = await startProject({
      'run-export': state('run-export', { pipelineName: 'extractEn' }),
      'run-id': state('run-id'),
      'run-bare': { runId: 'run-bare', state: 'unknown' },
    })

    const res = await fetch(`${handle.url}/api/runs`)
    const body = (await res.json()) as Array<Record<string, unknown>>
    const byId = new Map(body.map((entry) => [entry.id, entry]))
    expect(byId.get('run-export')).toMatchObject({ pipelineName: 'extractEn' })
    expect(byId.get('run-export')).not.toHaveProperty('pipelineFile')
    expect(byId.get('run-id')).toMatchObject({ pipelineName: 'pipe03-tool-chain' })
    // A record without any pipeline info keeps the old shape (the UI omits the label).
    expect(byId.get('run-bare')).toEqual({ id: 'run-bare', state: 'unknown' })
  })
})
