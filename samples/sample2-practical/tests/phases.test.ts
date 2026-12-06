import { readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isProcess } from '@mt/core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SAMPLE_DIR, privateSampleRoot, run, writeFileAt } from './helpers.js'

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

  it('keeps chapters/normalized byte-identical when the quality-signals stage runs', async () => {
    const root = await privateSampleRoot('quality-signals')
    try {
      const normalized = join(root, 'chapters', 'normalized')
      const schema = join(root, 'chapters', 'schema')
      const chapters: Array<[string, string]> = [
        ['chapter1.md', '# Chapter 1\n\nOne two three four five.\n'],
        ['chapter2.md', '# Chapter 2\n\nSix seven eight nine ten.\n'],
      ]
      for (const [name, text] of chapters) await writeFileAt(join(normalized, name), text)
      await writeFileAt(
        join(schema, 'stats.json'),
        `${JSON.stringify({ book: { mean: 20, threshold: 30 } })}\n`,
      )

      run('01-normalization.ts', { pipeline: 'quality', cwd: root, timeout: 120_000 })

      for (const [name, text] of chapters) {
        expect(await readFile(join(normalized, name), 'utf-8'), name).toBe(text)
      }
      const sidecar = JSON.parse(await readFile(join(schema, 'quality-signals.json'), 'utf-8')) as {
        chapters: Array<{ n: number }>
      }
      expect(sidecar.chapters.map((row) => row.n)).toEqual([1, 2])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
