import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  type TimingsRecord,
  parseArgs,
  runBook,
  selectStages,
  writeTimings,
} from '../scripts/run-book.js'

const roots: string[] = []

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-run-book-'))
  roots.push(root)
  return root
}

async function readTimings(dir: string): Promise<TimingsRecord> {
  return JSON.parse(await readFile(join(dir, 'timings.json'), 'utf-8')) as TimingsRecord
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('parseArgs', () => {
  it('requires a value for a bare --only', () => {
    expect(() => parseArgs(['--label', 'x', '--only'])).toThrow(/requires a chapter selection/)
  })

  it('accepts --only=<spec>', () => {
    expect(parseArgs(['--label', 'x', '--only=1-2']).only).toBe('1-2')
  })

  it('accepts --only <spec>', () => {
    expect(parseArgs(['--label', 'x', '--only', '1-2']).only).toBe('1-2')
  })
})

describe('selectStages', () => {
  it('defaults to the full canonical chain', () => {
    expect(selectStages()).toEqual([
      'stats',
      'split',
      'quality-signals',
      'summary',
      'ner',
      'vocabulary',
      'glossary',
      'glossary-index',
      'quality',
      'preprocess',
      'fixate-chunks',
      'chapters',
      'titles',
      'assemble',
    ])
  })

  it('runs the quality signals before the preparation quality gate', () => {
    expect(selectStages({ stages: 'quality,quality-signals' })).toEqual([
      'quality-signals',
      'quality',
    ])
  })

  it('keeps canonical order for --stages', () => {
    expect(selectStages({ stages: 'split,stats' })).toEqual(['stats', 'split'])
  })

  it('removes --skip stages, including after --stages', () => {
    expect(selectStages({ skip: 'split,stats' })).not.toContain('stats')
    expect(selectStages({ skip: 'split,stats' })).not.toContain('split')
    expect(selectStages({ stages: 'stats,split,summary', skip: 'stats' })).toEqual([
      'split',
      'summary',
    ])
  })

  it('rejects an unknown stage', () => {
    expect(() => selectStages({ stages: 'stats,nope' })).toThrow(/unknown stage 'nope'/)
  })
})

describe('writeTimings', () => {
  it('replaces the previous record atomically', async () => {
    const root = await makeRoot()
    const dir = join(root, 'runs', 'x')
    const first: TimingsRecord = {
      label: 'x',
      startedAt: '2026-01-01T00:00:00.000Z',
      stages: { stats: { ms: 10, status: 'ok', exitCode: 0 } },
      totalMs: 10,
    }
    await writeTimings(dir, first)
    const second: TimingsRecord = {
      ...first,
      finishedAt: '2026-01-01T00:00:01.000Z',
      stages: { stats: { ms: 99, status: 'failed', exitCode: 1 } },
      totalMs: 99,
      failedStage: 'stats',
    }
    await writeTimings(dir, second)

    const record = await readTimings(dir)
    expect(record.stages.stats?.ms).toBe(99)
    expect(record.failedStage).toBe('stats')
    expect(record.stages.split).toBeUndefined()
  })
})

describe('runBook', () => {
  it('records the timings shape and stops the chain on the first failure', async () => {
    const root = await makeRoot()
    const calls: string[] = []
    const result = await runBook({
      label: 'fake',
      root,
      stages: 'stats,split,summary',
      noBackup: true,
      checkBackend: false,
      log: () => {},
      runStage: async (stage) => {
        calls.push(stage)
        return stage === 'stats' ? 1 : 0
      },
    })

    expect(calls).toEqual(['stats'])
    expect(result.timings.label).toBe('fake')
    expect(result.timings.failedStage).toBe('stats')
    expect(result.timings.finishedAt).toBeTruthy()
    expect(typeof result.timings.totalMs).toBe('number')

    const record = await readTimings(join(root, 'runs', 'fake'))
    expect(record.stages.stats?.status).toBe('failed')
    expect(record.stages.stats?.status).toBe('failed')
    expect(record.stages.stats?.exitCode).toBe(1)
    expect(record.stages.split?.status).toBe('skipped')
    expect(record.stages.split?.exitCode).toBeNull()
  })

  it('runs every selected stage when all exit 0', async () => {
    const root = await makeRoot()
    const calls: string[] = []
    const result = await runBook({
      label: 'clean',
      root,
      stages: 'stats,split',
      noBackup: true,
      checkBackend: false,
      log: () => {},
      runStage: async (stage) => {
        calls.push(stage)
        return 0
      },
    })

    expect(calls).toEqual(['stats', 'split'])
    expect(result.timings.failedStage).toBeUndefined()
    expect(result.timings.stages.stats?.status).toBe('ok')
  })

  it('applies the names table after a successful glossary stage', async () => {
    const root = await makeRoot()
    await mkdir(join(root, 'chapters'), { recursive: true })
    await writeFile(
      join(root, 'chapters', 'glossary.json'),
      JSON.stringify({
        terms: [
          {
            id: 'nadia',
            term: 'Nadia',
            type: 'character',
            count: 1,
            firstChapter: 1,
            ru: null,
            aliases: [],
            references: [],
          },
          {
            id: 'lock',
            term: 'Lock',
            type: 'term',
            count: 1,
            firstChapter: 1,
            ru: null,
            aliases: [],
            references: [],
          },
        ],
      }),
    )
    await writeFile(
      join(root, 'chapters', 'names.json'),
      JSON.stringify({ people: { Nadia: { ru: 'Надя', gen: 'Нади', type: 'character' } } }),
    )

    const lines: string[] = []
    await runBook({
      label: 'glossary',
      root,
      stages: 'glossary',
      noBackup: true,
      checkBackend: false,
      log: (line) => lines.push(line),
      runStage: async () => 0,
    })

    expect(lines).toContain('stage=glossary names-applied=1 ignored=1')
    const glossary = JSON.parse(
      await readFile(join(root, 'chapters', 'glossary.json'), 'utf-8'),
    ) as { terms: Array<{ term: string; ru: string | null; ignored?: boolean }> }
    expect(glossary.terms.find((entry) => entry.term === 'Nadia')?.ru).toBe('Надя')
    expect(glossary.terms.find((entry) => entry.term === 'Lock')?.ignored).toBe(true)
  })

  it('logs names-applied=0 when the glossary stage wrote no glossary file', async () => {
    const root = await makeRoot()
    await mkdir(join(root, 'chapters'), { recursive: true })
    await writeFile(
      join(root, 'chapters', 'names.json'),
      JSON.stringify({ people: { Nadia: { ru: 'Надя', gen: 'Нади', type: 'character' } } }),
    )

    const lines: string[] = []
    const result = await runBook({
      label: 'no-glossary',
      root,
      stages: 'glossary',
      noBackup: true,
      checkBackend: false,
      log: (line) => lines.push(line),
      runStage: async () => 0,
    })

    expect(result.timings.failedStage).toBeUndefined()
    expect(lines.some((line) => line.startsWith('stage=glossary ok '))).toBe(true)
    expect(lines).toContain('stage=glossary names-applied=0')
  })

  it('stops the chain when the glossary stage fails and skips the names pass', async () => {
    const root = await makeRoot()
    await mkdir(join(root, 'chapters'), { recursive: true })
    await writeFile(
      join(root, 'chapters', 'names.json'),
      JSON.stringify({ people: { Nadia: { ru: 'Надя', gen: 'Нади', type: 'character' } } }),
    )

    const lines: string[] = []
    const result = await runBook({
      label: 'glossary-failed',
      root,
      stages: 'glossary,assemble',
      noBackup: true,
      checkBackend: false,
      log: (line) => lines.push(line),
      runStage: async (stage) => (stage === 'glossary' ? 1 : 0),
    })

    expect(result.timings.failedStage).toBe('glossary')
    expect(result.timings.stages.assemble?.status).toBe('skipped')
    expect(lines.some((line) => line.includes('names-applied'))).toBe(false)
  })

  it('logs names-applied=0 when the names table is missing', async () => {
    const root = await makeRoot()
    await mkdir(join(root, 'chapters'), { recursive: true })
    await writeFile(join(root, 'chapters', 'glossary.json'), '{"terms":[]}\n')

    const lines: string[] = []
    await runBook({
      label: 'no-names',
      root,
      stages: 'glossary',
      noBackup: true,
      checkBackend: false,
      log: (line) => lines.push(line),
      runStage: async () => 0,
    })

    expect(lines).toContain('stage=glossary names-applied=0')
  })

  it('passes canonical MT_ONLY_CHAPTERS to every stage when no chapters are renumbered', async () => {
    const root = await makeRoot()
    const seen: Array<string | undefined> = []
    await runBook({
      label: 'only-env',
      root,
      stages: 'stats,split,summary',
      only: '3,1-2',
      noBackup: true,
      checkBackend: false,
      log: () => {},
      runStage: async (_stage, env) => {
        seen.push(env?.MT_ONLY_CHAPTERS)
        return 0
      },
    })

    expect(seen).toEqual(['1,2,3', '1,2,3', '1,2,3'])
  })

  it('maps the selection to the chapters the split stage renumbers', async () => {
    const root = await makeRoot()
    const normalized = join(root, 'chapters', 'normalized')
    await mkdir(normalized, { recursive: true })
    await writeFile(join(normalized, 'chapter1.md'), 'stale\n')
    await writeFile(join(normalized, 'chapter2.md'), 'stale\n')

    const seen: Array<[string, string | undefined]> = []
    await runBook({
      label: 'only-split',
      root,
      stages: 'stats,split,summary',
      only: '5',
      noBackup: true,
      checkBackend: false,
      log: () => {},
      runStage: async (stage, env) => {
        seen.push([stage, env?.MT_ONLY_CHAPTERS])
        if (stage === 'split') {
          await writeFile(join(normalized, 'chapter1.md'), '# Chapter 1: Kestrel Point\n')
        }
        return 0
      },
    })

    expect(seen).toEqual([
      ['stats', '5'],
      ['split', '5'],
      ['summary', '1'],
    ])
  })

  it('records canonical MT_ONLY_CHAPTERS in meta.json knobs', async () => {
    const root = await makeRoot()
    await runBook({
      label: 'only-meta',
      root,
      stages: 'stats',
      only: '3,1-2',
      checkBackend: false,
      log: () => {},
      runStage: async () => 0,
    })

    const meta = JSON.parse(
      await readFile(join(root, 'runs', 'only-meta', 'meta.json'), 'utf-8'),
    ) as { knobs: Record<string, string> }
    expect(meta.knobs.MT_ONLY_CHAPTERS).toBe('1,2,3')
  })

  it('rejects an invalid or empty --only selection before the first stage', async () => {
    const root = await makeRoot()
    let calls = 0
    const runStage = async (): Promise<number> => {
      calls += 1
      return 0
    }

    await expect(
      runBook({
        label: 'bad-only',
        root,
        only: '1,x',
        noBackup: true,
        checkBackend: false,
        log: () => {},
        runStage,
      }),
    ).rejects.toThrow(/invalid chapter selection/)
    await expect(
      runBook({
        label: 'empty-only',
        root,
        only: '',
        noBackup: true,
        checkBackend: false,
        log: () => {},
        runStage,
      }),
    ).rejects.toThrow(/--only selects no chapters/)
    expect(calls).toBe(0)
  })

  it('restores the previous MT_ONLY_CHAPTERS after the run', async () => {
    const root = await makeRoot()
    const previous = process.env.MT_ONLY_CHAPTERS
    try {
      process.env.MT_ONLY_CHAPTERS = '9'
      await runBook({
        label: 'restore-set',
        root,
        stages: 'stats',
        only: '1-2',
        noBackup: true,
        checkBackend: false,
        log: () => {},
        runStage: async () => 0,
      })
      expect(process.env.MT_ONLY_CHAPTERS).toBe('9')

      Reflect.deleteProperty(process.env, 'MT_ONLY_CHAPTERS')
      await runBook({
        label: 'restore-unset',
        root,
        stages: 'stats',
        only: '1-2',
        noBackup: true,
        checkBackend: false,
        log: () => {},
        runStage: async () => 0,
      })
      expect(process.env.MT_ONLY_CHAPTERS).toBeUndefined()
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, 'MT_ONLY_CHAPTERS')
      else process.env.MT_ONLY_CHAPTERS = previous
    }
  })
})
