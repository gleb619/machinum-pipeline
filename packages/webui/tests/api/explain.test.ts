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

  it('trims the explanation to a step target', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/basic.ts')}&step=2`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      explanation: {
        runnable: {
          pipelines: Array<{
            id: string
            stepCount: number
            steps: Array<{ index: number }>
          }>
        }
        target?: { pipelineId: string; stepIndex: number }
      }
    }
    expect(body.explanation.target).toEqual({ pipelineId: 'basic', stepIndex: 2 })
    expect(body.explanation.runnable.pipelines).toHaveLength(1)
    expect(body.explanation.runnable.pipelines[0]?.id).toBe('basic')
    expect(body.explanation.runnable.pipelines[0]?.stepCount).toBe(2)
    expect(body.explanation.runnable.pipelines[0]?.steps.map((step) => step.index)).toEqual([1, 2])
  })

  it('targets a defineProcess child by id', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/process.ts')}&pipeline=proc-pass&step=1`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      explanation: {
        runnable: { pipelines: Array<{ id: string; stepCount: number }> }
        target?: { pipelineId: string; stepIndex: number }
      }
    }
    expect(body.explanation.target).toEqual({ pipelineId: 'proc-pass', stepIndex: 1 })
    expect(body.explanation.runnable.pipelines.map((pipeline) => pipeline.id)).toEqual([
      'proc-pass',
    ])
    expect(body.explanation.runnable.pipelines[0]?.stepCount).toBe(1)
  })

  it('auto-selects a defineProcess child that covers the step', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/process.ts')}&step=3`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      explanation: {
        runnable: { pipelines: Array<{ id: string; stepCount: number }> }
        target?: { pipelineId: string; stepIndex: number }
      }
    }
    expect(body.explanation.target).toEqual({ pipelineId: 'proc-work', stepIndex: 3 })
    expect(body.explanation.runnable.pipelines[0]?.stepCount).toBe(3)
  })

  it('clamps a step beyond the pipeline to its last step', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/basic.ts')}&step=999`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      explanation: {
        runnable: { pipelines: Array<{ stepCount: number }> }
        target?: { pipelineId: string; stepIndex: number }
      }
    }
    expect(body.explanation.target).toEqual({ pipelineId: 'basic', stepIndex: 4 })
    expect(body.explanation.runnable.pipelines[0]?.stepCount).toBe(4)
  })

  it('rejects an unknown pipeline id with 404', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/process.ts')}&pipeline=nope&step=1`,
    )
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'Unknown pipeline: nope' })
  })

  it('rejects an invalid step with 400', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/basic.ts')}&step=0`,
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'step must be a positive integer' })
  })

  it('keeps the full model without a target when step is absent', async () => {
    const response = await fetch(
      `${handle.url}/api/pipelines/explain?declared=${encodeURIComponent('pipelines/basic.ts')}&pipeline=basic`,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      explanation: { target?: unknown; runnable: { pipelines: Array<{ stepCount: number }> } }
    }
    expect(body.explanation.target).toBeUndefined()
    expect(body.explanation.runnable.pipelines[0]?.stepCount).toBe(4)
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
