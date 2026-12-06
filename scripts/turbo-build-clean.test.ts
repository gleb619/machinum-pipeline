import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')

interface PackageJson {
  scripts?: Record<string, string>
}

interface TurboJson {
  tasks: Record<string, { dependsOn?: string[]; cache?: boolean }>
}

function workspacePackages(): { name: string; scripts: Record<string, string> }[] {
  return readdirSync(join(ROOT, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const path = join(ROOT, 'packages', entry.name, 'package.json')
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as PackageJson
      return { name: entry.name, scripts: parsed.scripts ?? {} }
    })
}

describe('turbo build task', () => {
  const turbo = JSON.parse(readFileSync(join(ROOT, 'turbo.json'), 'utf8')) as TurboJson

  it('cleans the previous dist before every build, including cache replay', () => {
    expect(turbo.tasks.build?.dependsOn).toContain('clean')
    expect(turbo.tasks.clean?.cache).toBe(false)
  })

  it('every package with a build script also defines clean', () => {
    const missing = workspacePackages()
      .filter((pkg) => pkg.scripts.build !== undefined && pkg.scripts.clean === undefined)
      .map((pkg) => pkg.name)
    expect(missing).toEqual([])
  })

  it('every clean drops the build info so the next tsc cannot no-op', () => {
    const stale = workspacePackages()
      .filter((pkg) => pkg.scripts.build !== undefined)
      .filter((pkg) => !pkg.scripts.clean?.includes('*.tsbuildinfo'))
      .map((pkg) => pkg.name)
    expect(stale).toEqual([])
  })
})
