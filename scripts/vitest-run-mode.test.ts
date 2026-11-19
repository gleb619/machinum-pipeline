import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')

/** Bare `vitest` picks watch mode on a TTY; `vitest run` always exits after one pass. */
const VITEST_COMMAND = /\bvitest\b(?![\w.-])/g

/** Project directories holding a `package.json` and/or a vitest config. */
function projectDirs(): string[] {
  const groups = ['packages', 'samples']
  const dirs = [rootDir, join(rootDir, 'sandbox')]
  for (const group of groups) {
    const groupDir = join(rootDir, group)
    if (!existsSync(groupDir)) continue
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      dirs.push(join(groupDir, entry.name))
    }
  }
  return dirs.filter((dir) => statSync(dir).isDirectory())
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function scriptsOf(dir: string): Array<{ key: string; command: string }> {
  const path = join(dir, 'package.json')
  if (!existsSync(path)) return []
  const parsed = readJson(path)
  if (!isRecord(parsed) || !isRecord(parsed.scripts)) return []
  return Object.entries(parsed.scripts)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([key, command]) => ({ key, command }))
}

function vitestConfigFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((name) => /^vitest.*\.config\.ts$/.test(name))
    .map((name) => join(dir, name))
}

/** Offsets of every `vitest` command token in a shell command, with the text that follows it. */
function vitestCommands(command: string): Array<{ index: number; length: number; rest: string }> {
  const found: Array<{ index: number; length: number; rest: string }> = []
  for (const match of command.matchAll(VITEST_COMMAND)) {
    const index = match.index ?? 0
    found.push({ index, length: match[0].length, rest: command.slice(index + match[0].length) })
  }
  return found
}

describe('vitest run mode', () => {
  it('runs vitest in run mode in every package.json script', () => {
    const violations: string[] = []
    for (const dir of projectDirs()) {
      for (const { key, command } of scriptsOf(dir)) {
        for (const invocation of vitestCommands(command)) {
          if (/^\s+run(\s|$)/.test(invocation.rest)) continue
          violations.push(`${relative(rootDir, join(dir, 'package.json'))}: "${key}" -> ${command}`)
        }
      }
    }
    expect(violations.sort()).toEqual([])
  })

  it('pins watch: false and bail in every vitest config', () => {
    const violations: string[] = []
    for (const dir of projectDirs()) {
      for (const file of vitestConfigFiles(dir)) {
        const source = readFileSync(file, 'utf8')
        const missing = ['watch: false', 'bail: 1'].filter((needle) => !source.includes(needle))
        if (missing.length > 0) {
          violations.push(`${relative(rootDir, file)}: missing ${missing.join(', ')}`)
        }
      }
    }
    expect(violations.sort()).toEqual([])
  })

  it('has a vitest config for every project that runs vitest', () => {
    const violations: string[] = []
    for (const dir of projectDirs()) {
      const runs = scriptsOf(dir).some(({ command }) => vitestCommands(command).length > 0)
      if (runs && vitestConfigFiles(dir).length === 0) {
        violations.push(`${relative(rootDir, dir)}: runs vitest but has no vitest config`)
      }
    }
    expect(violations.sort()).toEqual([])
  })
})
