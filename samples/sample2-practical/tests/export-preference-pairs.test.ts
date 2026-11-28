import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  MIN_SCORE_GAP,
  PREFERENCE_SCHEMA,
  exportPreferencePairs,
  runCli,
} from '../scripts/export-preference-pairs.js'

const roots: string[] = []

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mt-pairs-'))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

interface Side {
  id: string
  content: string
  score: number
}

function entry(options: {
  promptHash: string
  winner: string | null
  sides: Side[]
  prompt?: { system: string; user: string } | undefined
  chapter?: number
  stage?: string
}): Record<string, unknown> {
  return {
    stage: options.stage ?? 'translate',
    ...(options.chapter !== undefined ? { chapter: options.chapter } : {}),
    promptHash: options.promptHash,
    ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
    winner: options.winner,
    scoreGap: 0,
    candidates: options.sides.map((side) => ({
      id: side.id,
      tool: 'translate',
      model: `model-${side.id}`,
      eligible: side.score > 0,
      score: side.score,
      latencyMs: 10,
      completionTokens: 5,
      content: side.content,
    })),
  }
}

const PROMPT = { system: 'SYS', user: 'Переведи.' }

function goodEntry(): Record<string, unknown> {
  return entry({
    promptHash: 'good',
    winner: 'primary',
    chapter: 3,
    prompt: PROMPT,
    sides: [
      { id: 'primary', content: '<result>Хорошо</result>', score: 0.9 },
      { id: 'secondary', content: '<result>Плохо</result>', score: 0.6 },
    ],
  })
}

function identicalEntry(): Record<string, unknown> {
  return entry({
    promptHash: 'same',
    winner: 'primary',
    prompt: PROMPT,
    sides: [
      { id: 'primary', content: '<result>Одно и то же</result>', score: 0.9 },
      { id: 'secondary', content: '<result>Одно  и\nто же</result>', score: 0.5 },
    ],
  })
}

function smallGapEntry(): Record<string, unknown> {
  return entry({
    promptHash: 'close',
    winner: 'primary',
    prompt: PROMPT,
    sides: [
      { id: 'primary', content: '<result>Вариант А</result>', score: 0.8 },
      { id: 'secondary', content: '<result>Вариант Б</result>', score: 0.8 - MIN_SCORE_GAP / 2 },
    ],
  })
}

function malformedEntry(): Record<string, unknown> {
  return { stage: 'translate', promptHash: 'broken', candidates: [], winner: null, scoreGap: 0 }
}

function toJsonl(entries: readonly unknown[]): string {
  return `${entries.map((line) => JSON.stringify(line)).join('\n')}\n`
}

describe('preference pair export', () => {
  it('keeps the one clean pair and drops identical, close and malformed entries', () => {
    const result = exportPreferencePairs(
      toJsonl([goodEntry(), identicalEntry(), smallGapEntry(), malformedEntry()]),
    )

    expect(result.pairs).toHaveLength(1)
    expect(result.pairs[0]).toEqual({
      schema: PREFERENCE_SCHEMA,
      stage: 'translate',
      chapter: 3,
      system: 'SYS',
      user: 'Переведи.',
      chosen: '<result>Хорошо</result>',
      rejected: '<result>Плохо</result>',
      scoreGap: 0.3,
      models: { chosen: 'model-primary', rejected: 'model-secondary' },
    })
    expect(result.dropped).toEqual({ malformed: 1, identical: 1, gap: 1, duplicate: 0 })
    expect(result.byStage).toEqual([{ stage: 'translate', pairs: 1 }])
  })

  it('counts an unparseable report line as malformed', () => {
    const result = exportPreferencePairs(`{"stage": "translate"}\nnot json\n`)
    expect(result.pairs).toHaveLength(0)
    expect(result.dropped.malformed).toBe(2)
  })

  it('dedupes by promptHash + chosen and counts the drop', () => {
    const twice = toJsonl([goodEntry(), goodEntry()])
    const result = exportPreferencePairs(twice)
    expect(result.pairs).toHaveLength(1)
    expect(result.dropped.duplicate).toBe(1)
  })

  it('writes one JSON line per pair and prints the counts', async () => {
    const root = await makeRoot()
    const input = join(root, 'scored-candidates.jsonl')
    const output = join(root, 'pairs.jsonl')
    await writeFile(input, toJsonl([goodEntry(), identicalEntry(), smallGapEntry()]), 'utf-8')

    expect(runCli(['--in', input, '--out', output])).toBe(0)

    const lines = (await readFile(output, 'utf-8')).split('\n').filter((line) => line !== '')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0] ?? '{}')).toMatchObject({
      schema: PREFERENCE_SCHEMA,
      stage: 'translate',
    })
  })
})
