import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')

/**
 * Packages in scope for the per-package `constants.ts` policy (T312). The path is the
 * package's source root; `router` and `webui` keep their server code outside `src/`.
 */
const GUARDED_PACKAGES: ReadonlyArray<{ name: string; dir: string }> = [
  { name: 'core', dir: 'packages/core/src' },
  { name: 'tools', dir: 'packages/tools/src' },
  { name: 'cli', dir: 'packages/cli/src' },
  { name: 'waypoint', dir: 'packages/waypoint/src' },
  { name: 'router', dir: 'packages/router/server' },
  { name: 'webui', dir: 'packages/webui/server' },
  { name: 'mcp', dir: 'packages/mcp/src' },
  { name: 'plugins', dir: 'packages/plugins/src' },
  { name: 'tui', dir: 'packages/tui/src' },
]

/** A module-level, non-exported SCREAMING_CASE constant declaration. */
const MODULE_CONST = /^const ([A-Z][A-Z0-9_]+)\b/
const ALLOW = '// constants-allow:'

interface Violation {
  file: string
  line: number
  text: string
}

function collectTsFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'dist' || entry.name === 'node_modules') continue
      files.push(...collectTsFiles(fullPath))
      continue
    }
    if (!entry.isFile()) continue
    if (!entry.name.endsWith('.ts')) continue
    if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.d.ts')) continue
    files.push(fullPath)
  }
  return files
}

/**
 * Static module-level literals belong in the package's `constants.ts`. A declaration that
 * deliberately stays local (single use, runtime-derived value, structural map) must carry a
 * `// constants-allow: <reason>` comment on the line directly above it.
 */
function findViolations(dir: string): Violation[] {
  const violations: Violation[] = []
  for (const file of collectTsFiles(dir)) {
    if (file.endsWith(`${join('/', 'constants.ts')}`)) continue
    const lines = readFileSync(file, 'utf-8').split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      const text = lines[index] ?? ''
      if (!MODULE_CONST.test(text)) continue
      const previous = lines[index - 1] ?? ''
      if (previous.includes(ALLOW)) continue
      violations.push({ file: relative(rootDir, file), line: index + 1, text: text.trim() })
    }
  }
  return violations
}

describe('per-package constants.ts ownership', () => {
  for (const pkg of GUARDED_PACKAGES) {
    it(`${pkg.name}: every module-level const has a constants.ts home or an allow comment`, () => {
      const violations = findViolations(join(rootDir, pkg.dir))
      const detail = violations.map((v) => `${v.file}:${v.line}: ${v.text}`).join('\n')
      expect(violations, detail).toEqual([])
    })

    it(`${pkg.name}: constants.ts exists and exports every constant`, () => {
      const constantsPath = join(rootDir, pkg.dir, 'constants.ts')
      expect(existsSync(constantsPath), `${pkg.name} constants.ts is missing`).toBe(true)
      const lines = readFileSync(constantsPath, 'utf-8').split('\n')
      const unexported = lines
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => MODULE_CONST.test(line))
        .map(({ line, index }) => `constants.ts:${index + 1}: ${line.trim()}`)
      expect(unexported, `${pkg.name} constants must be exported`).toEqual([])
    })
  }

  it('dedupes LIFECYCLE_TYPES into waypoint/constants.ts', () => {
    const owners = GUARDED_PACKAGES.flatMap((pkg) =>
      collectTsFiles(join(rootDir, pkg.dir))
        .filter((file) => readFileSync(file, 'utf-8').includes('const LIFECYCLE_TYPES'))
        .map((file) => relative(rootDir, file)),
    )
    expect(owners).toEqual(['packages/waypoint/src/constants.ts'])
  })

  it('dedupes SAFE_PROJECT_ID into core/constants.ts', () => {
    const owners = GUARDED_PACKAGES.flatMap((pkg) =>
      collectTsFiles(join(rootDir, pkg.dir))
        .filter((file) => readFileSync(file, 'utf-8').includes('const SAFE_PROJECT_ID'))
        .map((file) => relative(rootDir, file)),
    )
    expect(owners).toEqual(['packages/core/src/constants.ts'])
  })
})
