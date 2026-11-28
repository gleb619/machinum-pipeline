import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')
const packagesDir = join(rootDir, 'packages')

interface PackageScope {
  dir: string
  tsconfig: string
}

/** Packages that keep integration/architecture tests in a top-level `tests/` folder. */
function packagesWithTests(): PackageScope[] {
  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(packagesDir, entry.name, 'tests')))
    .map((entry) => ({
      dir: join(packagesDir, entry.name),
      tsconfig: join(packagesDir, entry.name, 'tsconfig.json'),
    }))
}

function includePatterns(tsconfig: string): string[] {
  const config = JSON.parse(readFileSync(tsconfig, 'utf8')) as { include?: unknown }
  return Array.isArray(config.include) ? config.include.filter((p) => typeof p === 'string') : []
}

function coversTests(patterns: string[]): boolean {
  return patterns.some(
    (pattern) =>
      pattern === 'tests' || pattern.startsWith('tests/') || pattern.startsWith('./tests'),
  )
}

describe('package typecheck scope', () => {
  it('every package with a tests/ folder includes it in tsconfig.json', () => {
    const offenders = packagesWithTests()
      .filter((pkg) => !coversTests(includePatterns(pkg.tsconfig)))
      .map((pkg) => relative(rootDir, pkg.dir))

    expect(
      offenders,
      'add the tests folder to the package tsconfig include so `tsc --noEmit` sees test type errors',
    ).toEqual([])
  })

  it('every package with a tests/ folder runs a typecheck script', () => {
    const offenders = packagesWithTests()
      .filter((pkg) => {
        const manifest = JSON.parse(readFileSync(join(pkg.dir, 'package.json'), 'utf8')) as {
          scripts?: Record<string, string>
        }
        return !manifest.scripts?.typecheck
      })
      .map((pkg) => relative(rootDir, pkg.dir))

    expect(offenders, 'add a `typecheck` script so turbo typecheck covers the package').toEqual([])
  })
})
