import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
const TASKS = ['test', 'test:coverage'] as const

interface TurboJson {
  tasks: Record<string, { inputs?: string[] }>
}

describe('turbo test task inputs', () => {
  const turbo = JSON.parse(readFileSync(join(ROOT, 'turbo.json'), 'utf8')) as TurboJson

  for (const task of TASKS) {
    it(`invalidates ${task} on every tracked package file`, () => {
      const inputs = turbo.tasks[task]?.inputs
      expect(inputs).toBeDefined()
      expect(inputs).toContain('$TURBO_DEFAULT$')
    })
  }
})
