import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')

/** File under `scripts/` invoked by a root package.json script. */
const SCRIPT_FILE = /\bscripts\/[\w./-]*\.(?:ts|tsx|js|mjs|cjs|sh)\b/g

interface RootPackageJson {
  scripts?: Record<string, string>
}

/** Every `scripts/` file referenced by a root package.json command, deduped and sorted. */
function referencedScriptFiles(): string[] {
  const parsed = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as RootPackageJson
  const found = new Set<string>()
  for (const command of Object.values(parsed.scripts ?? {})) {
    for (const match of command.matchAll(SCRIPT_FILE)) found.add(match[0])
  }
  return [...found].sort()
}

/**
 * Paths tracked under `scripts/`, or `null` when the checkout has no git metadata (published
 * tarball, Docker build context) so the tracking assertion can be skipped instead of failing.
 */
function trackedScriptFiles(): Set<string> | null {
  try {
    const output = execFileSync('git', ['ls-files', 'scripts'], { cwd: rootDir, encoding: 'utf8' })
    return new Set(output.split('\n').filter(Boolean))
  } catch {
    return null
  }
}

const referenced = referencedScriptFiles()
const tracked = trackedScriptFiles()

describe('root package.json script files', () => {
  it('references scripts that exist in a fresh checkout', () => {
    expect(referenced.length).toBeGreaterThan(0)
    expect(referenced.filter((file) => !existsSync(join(rootDir, file)))).toEqual([])
  })

  it.skipIf(tracked === null)('tracks every referenced script so clones receive it', () => {
    const trackedPaths = tracked ?? new Set<string>()
    expect(referenced.filter((file) => !trackedPaths.has(file))).toEqual([])
  })
})
