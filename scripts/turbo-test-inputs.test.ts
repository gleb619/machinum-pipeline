import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { globToRegExp } from './lint-file-size'

const ROOT = resolve(import.meta.dirname, '..')
const TASKS = ['test', 'test:coverage'] as const

interface TurboJson {
  tasks: Record<string, { inputs?: string[] }>
}

function packageRelativeTrackedFiles(): string[] {
  const tracked = execFileSync('git', ['ls-files', 'packages/*/src/**', 'packages/*/tests/**'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  return tracked
    .split('\n')
    .filter((file) => file.endsWith('.ts'))
    .map((file) => file.replace(/^packages\/[^/]+\//, ''))
    .sort()
}

function uncoveredFiles(inputs: readonly string[], files: readonly string[]): string[] {
  const globs = inputs.map(globToRegExp)
  return files.filter((file) => !globs.some((re) => re.test(file)))
}

describe('turbo test task inputs', () => {
  const turbo = JSON.parse(readFileSync(join(ROOT, 'turbo.json'), 'utf8')) as TurboJson
  const files = packageRelativeTrackedFiles()

  for (const task of TASKS) {
    it(`covers every tracked package source and test file for ${task}`, () => {
      const inputs = turbo.tasks[task]?.inputs
      expect(inputs).toBeDefined()
      expect(uncoveredFiles(inputs ?? [], files)).toEqual([])
    })
  }
})
