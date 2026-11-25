import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

const PROJECT = join(import.meta.dirname, '..', 'fixtures', 'graph-project')

describe('GET /api/pipelines/explain', () => {
  let handle: BackendHandle

  beforeAll(async () => {
    handle = await startBackend({ port: 0, host: '127.0.0.1', router: false, projectRoot: PROJECT })
  })

  afterAll(async () => {
    await handle.close()
  })

  it('returns the mt explain model for a declared pipeline', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/basic.ts')}`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      declared: string
      explanation: {
        schemaVersion: number
        command: string
        runnable: {
          kind: string
          id: string
          pipelineCount: number
          pipelines: Array<{
            id: string
            stepCount: number
            steps: Array<{ index: number; type: string; description: string; cardinality: string }>
          }>
        }
        warnings: string[]
      }
    }
    expect(body.declared).toBe('pipelines/basic.ts')
    expect(body.explanation.schemaVersion).toBe(1)
    expect(body.explanation.command).toBe('mt explain')
    expect(body.explanation.runnable.kind).toBe('pipeline')
    expect(body.explanation.runnable.id).toBe('basic')
    expect(body.explanation.runnable.pipelineCount).toBe(1)

    const pipeline = body.explanation.runnable.pipelines[0]
    expect(pipeline?.id).toBe('basic')
    expect(pipeline?.stepCount).toBe(4)
    expect(pipeline?.steps.map((step) => step.type)).toEqual(['source', 'flatmap', 'tap', 'target'])
    expect(pipeline?.steps.map((step) => step.index)).toEqual([1, 2, 3, 4])
    for (const step of pipeline?.steps ?? []) {
      expect(step.description.length).toBeGreaterThan(0)
      expect(step.cardinality.length).toBeGreaterThan(0)
    }
  })

  it('returns one explained pipeline per defineProcess child', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/process.ts')}`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      explanation: {
        runnable: {
          kind: string
          id: string
          pipelineCount: number
          pipelines: Array<{ id: string }>
        }
      }
    }
    expect(body.explanation.runnable.kind).toBe('process')
    expect(body.explanation.runnable.id).toBe('proc')
    expect(body.explanation.runnable.pipelineCount).toBe(2)
    expect(body.explanation.runnable.pipelines.map((pipeline) => pipeline.id)).toEqual([
      'proc-pass',
      'proc-work',
    ])
  })

  it('rejects a missing declared parameter with 400', async () => {
    const response = await fetch(`${handle.url}/api/pipelines/explain`)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'declared is required' })
  })

  it('answers 404 for a file mt.json does not declare', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('mt.json')}`,
    )
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Pipeline not declared: mt.json' })
  })

  it('rejects a path escaping the project root with 400', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('../outside.ts')}`,
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'Path outside project' })
  })
})
