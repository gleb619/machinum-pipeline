import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CHAPTERS, SAMPLE_DIR, clean, logs, run } from './helpers.js'

const OUTPUT = join(CHAPTERS, 'filters.md')

let hasFailure = false

beforeAll(async () => {
  await clean(OUTPUT, join(SAMPLE_DIR, '.mt'))
})

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (!hasFailure) await clean(OUTPUT)
})

function valuesOf(stdout: string, key: string): number[] {
  return logs(stdout)
    .filter((entry) => entry[key] !== undefined)
    .map((entry) => Number(entry[key]))
}

describe('pipe12 filters', () => {
  it('chains named and inline filters down to 7 and 9', async () => {
    run('pipe12-filters.ts')
    const values = (await readFile(OUTPUT, 'utf-8'))
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map(Number)
    expect(values).toEqual([7, 9])
  })

  it('reports kept/dropped counts for every filter step', () => {
    const stdout = run('pipe12-filters.ts')
    const summaries = logs(stdout).filter((entry) => entry.kept !== undefined)
    expect(summaries.map((entry) => [entry.filter, entry.kept, entry.dropped])).toEqual([
      ['filter://odd', 5, 5],
      ['inline:pipe12-filters#2', 4, 1],
      ['filter://gt/3', 2, 2],
    ])
  })

  it('logs the surviving values from the child pipe and the parent', () => {
    const stdout = run('pipe12-filters.ts')
    expect(valuesOf(stdout, 'childValue')).toEqual([7, 9])
    expect(valuesOf(stdout, 'keptValue')).toEqual([7, 9])
  })
})
