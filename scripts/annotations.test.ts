import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cliCommandModules } from './annotations'

const ROOT = resolve(__dirname, '..')
const COMMANDS_DIST = join(ROOT, 'packages', 'cli', 'dist', 'commands')

describe('cliCommandModules', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'annotations-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('walks nested command modules in sorted order', () => {
    const commands = join(root, 'packages', 'cli', 'dist', 'commands')
    mkdirSync(join(commands, 'vault'), { recursive: true })
    writeFileSync(join(commands, 'vault.js'), '')
    writeFileSync(join(commands, 'vault', 'command.js'), '')
    mkdirSync(join(commands, 'info'), { recursive: true })
    writeFileSync(join(commands, 'info', 'command.js'), '')

    expect(cliCommandModules(root)).toEqual([
      join(commands, 'info', 'command.js'),
      join(commands, 'vault.js'),
      join(commands, 'vault', 'command.js'),
    ])
  })

  it('skips test, declaration and map files', () => {
    const commands = join(root, 'packages', 'cli', 'dist', 'commands')
    mkdirSync(commands, { recursive: true })
    for (const name of ['run.js', 'run.test.js', 'run.d.ts', 'run.js.map']) {
      writeFileSync(join(commands, name), '')
    }

    expect(cliCommandModules(root)).toEqual([join(commands, 'run.js')])
  })

  it('returns no modules for an empty commands directory', () => {
    mkdirSync(join(root, 'packages', 'cli', 'dist', 'commands'), { recursive: true })
    expect(cliCommandModules(root)).toEqual([])
  })

  it('discovers the built CLI command modules', () => {
    const modules = cliCommandModules(ROOT)

    expect(modules.length).toBeGreaterThan(0)
    for (const modulePath of modules) {
      expect(modulePath.startsWith(`${COMMANDS_DIST}/`)).toBe(true)
      expect(existsSync(modulePath)).toBe(true)
    }
    expect(modules.some((modulePath) => modulePath.includes('/vault/'))).toBe(true)
  })
})
