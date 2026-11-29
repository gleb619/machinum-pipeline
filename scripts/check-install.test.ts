import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { STALE_MESSAGE, checkInstall } from './check-install'

let root: string

const scriptPath = resolve(import.meta.dirname, 'check-install.ts')

/** Run the preflight as the CLI does, so exit code and stderr are covered too. */
function runCli(fixture: string): { status: number | null; stderr: string } {
  const result = spawnSync(process.execPath, ['--import', 'tsx', scriptPath, fixture], {
    encoding: 'utf8',
  })
  return { status: result.status, stderr: result.stderr }
}

function writeProject(opts: { modulesYaml?: boolean; lockCopy?: string }): void {
  mkdirSync(join(root, 'node_modules', '.pnpm'), { recursive: true })
  writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfile: v9\nimporters: {}\n')
  if (opts.modulesYaml)
    writeFileSync(join(root, 'node_modules', '.modules.yaml'), 'layoutVersion: 5\n')
  if (opts.lockCopy !== undefined) {
    writeFileSync(join(root, 'node_modules', '.pnpm', 'lock.yaml'), opts.lockCopy)
  }
}

describe('checkInstall', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'check-install-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('passes when node_modules is in sync with the lockfile', () => {
    writeProject({ modulesYaml: true, lockCopy: 'lockfile: v9\nimporters: {}\n' })
    expect(checkInstall(root)).toBeNull()
  })

  it('fails with the install hint when the installed lockfile differs', () => {
    writeProject({ modulesYaml: true, lockCopy: 'lockfile: v9\nimporters: { changed: {} }\n' })
    expect(checkInstall(root)).toBe(STALE_MESSAGE)
  })

  it('fails with the install hint when the installed lockfile copy is missing', () => {
    writeProject({ modulesYaml: true })
    expect(checkInstall(root)).toBe(STALE_MESSAGE)
  })

  it('fails with the install hint when node_modules/.modules.yaml is missing', () => {
    writeProject({ lockCopy: 'lockfile: v9\nimporters: {}\n' })
    expect(checkInstall(root)).toBe(STALE_MESSAGE)
  })

  it('exits 1 with the install hint on stderr when stale', () => {
    writeProject({ modulesYaml: true, lockCopy: 'lockfile: v9\nimporters: { changed: {} }\n' })
    const { status, stderr } = runCli(root)
    expect(status).toBe(1)
    expect(stderr.trim()).toBe(STALE_MESSAGE)
  })

  it('exits 1 with the install hint on stderr when node_modules is missing', () => {
    writeProject({ lockCopy: 'lockfile: v9\nimporters: {}\n' })
    const { status, stderr } = runCli(root)
    expect(status).toBe(1)
    expect(stderr.trim()).toBe(STALE_MESSAGE)
  })

  it('exits 0 silently when in sync', () => {
    writeProject({ modulesYaml: true, lockCopy: 'lockfile: v9\nimporters: {}\n' })
    const { status, stderr } = runCli(root)
    expect(status).toBe(0)
    expect(stderr).toBe('')
  })
})
