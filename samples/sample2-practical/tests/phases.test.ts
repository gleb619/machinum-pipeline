import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isProcess } from '@mt/core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SAMPLE_DIR } from './helpers.js'

let normalizationModule: typeof import('../pipelines/01-normalization.js')
let normalization: unknown
let preparation: unknown
let translation: unknown

function pipelineIds(runnable: unknown): string[] {
  if (!isProcess(runnable)) throw new Error('expected a process')
  return runnable.pipelines.map((pipeline) => pipeline.id)
}

beforeAll(async () => {
  vi.stubEnv('MT_LLM_TOOL', 'mock')
  vi.stubEnv('MT_ALLOW_MOCK', '1')
  normalizationModule = await import('../pipelines/01-normalization.js')
  normalization = normalizationModule.default
  preparation = (await import('../pipelines/03-preparation.js')).default
  translation = (await import('../pipelines/04-translation.js')).default
})

afterAll(() => {
  vi.unstubAllEnvs()
})

describe('pipeline phases', () => {
  it('keeps exactly the three phase modules as entry points', async () => {
    const files = (await readdir(join(SAMPLE_DIR, 'pipelines'))).filter((file) =>
      file.endsWith('.ts'),
    )
    expect(files.sort()).toEqual(['01-normalization.ts', '03-preparation.ts', '04-translation.ts'])
  })

  it('keeps the filtering examples as extra exports of the normalization module', () => {
    expect(normalizationModule.cleanup.id).toBe('practical-filter-cleanup')
    expect(normalizationModule.seriesFilter.id).toBe('practical-filter-series')
    expect(pipelineIds(normalization)).not.toContain('practical-filter-cleanup')
    expect(pipelineIds(normalization)).not.toContain('practical-filter-series')
  })

  it('groups the book flow into normalization, preparation and translation', () => {
    expect(pipelineIds(normalization)).toEqual([
      'practical-stats',
      'practical-split',
      'practical-quality-signals',
    ])
    expect(pipelineIds(preparation)).toEqual([
      'practical-summary',
      'practical-ner',
      'practical-vocabulary',
      'practical-glossary',
      'practical-glossary-index',
      'practical-quality',
      'practical-seed-prepared',
      'practical-preprocess',
      'practical-fixate',
    ])
    expect(pipelineIds(translation)).toEqual([
      'practical-translate-chunks',
      'practical-translate-titles',
      'practical-assemble',
    ])
  })

  it('keeps the phase processes sequential', () => {
    for (const phase of [normalization, preparation, translation]) {
      if (!isProcess(phase)) throw new Error('expected a process')
      expect(phase.mode).toBe('sync')
    }
  })
})
