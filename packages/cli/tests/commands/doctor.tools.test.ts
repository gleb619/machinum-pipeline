import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectDoctor } from '../../src/commands/doctor.js'
import type { DoctorTools } from '../../src/commands/doctor/types.js'

describe('doctor tools path', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'mt-doctor-tools-'))
    await writeFile(
      join(testDir, 'mt.json'),
      JSON.stringify({ pipelines: [], settings: { 'llm.model.a': 'stage-model' } }),
      'utf-8',
    )
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it('lists the candidates and probe results the optional tools module reports', async () => {
    const calls: string[] = []
    const tools: DoctorTools = {
      readLlmConfig: () => {
        calls.push('readLlmConfig')
        return { tool: 'router', model: 'router/base-model' }
      },
      readCandidates: (stage) => {
        calls.push(`readCandidates:${stage}`)
        return [{ id: 'ollama/local', provider: 'ollama', model: 'local' }]
      },
      probeLlmConfig: async (_ctx, layer) => {
        calls.push(`probeLlmConfig:${layer.provider}/${layer.model}`)
        return { ok: true, status: 200, latencyMs: 3, contentChars: 4, reasoningChars: 0 }
      },
      probeCandidate: async (_ctx, candidate) => {
        calls.push(`probeCandidate:${candidate.id}`)
        return {
          result: {
            ok: false,
            status: 503,
            latencyMs: 5,
            contentChars: 0,
            reasoningChars: 0,
            reason: 'unreachable',
          },
        }
      },
    }

    const document = await collectDoctor(
      testDir,
      { json: true, probe: true },
      {},
      async () => tools,
    )

    expect(document.backend).toEqual({ tool: 'router', model: 'router/base-model' })
    expect(document.stages).toHaveLength(1)
    expect(document.stages[0]?.model).toBe('stage-model')
    expect(document.stages[0]?.candidates).toEqual([
      { id: 'ollama/local', provider: 'ollama', model: 'local' },
    ])
    expect(document.stages[0]?.probe?.ok).toBe(true)
    expect(document.checks).toContainEqual(
      expect.objectContaining({ id: 'probe', status: 'ok', stage: 'a' }),
    )
    expect(document.checks).toContainEqual(
      expect.objectContaining({ id: 'probe-candidate', status: 'fail', stage: 'a' }),
    )
    expect(document.checks.find((entry) => entry.id === 'probe-candidate')?.message).toContain(
      'unreachable',
    )
    expect(calls).toEqual([
      'readLlmConfig',
      'readCandidates:a',
      'probeLlmConfig:router/stage-model',
      'probeCandidate:ollama/local',
    ])
  })
})
