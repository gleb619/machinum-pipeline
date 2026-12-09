import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '..')
const rootPackageJson = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
}

function samplesWithTestScript(): string[] {
  return readdirSync(join(rootDir, 'samples'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => {
      try {
        const pkg = JSON.parse(
          readFileSync(join(rootDir, 'samples', entry.name, 'package.json'), 'utf8'),
        ) as { scripts?: Record<string, string> }
        return typeof pkg.scripts?.test === 'string'
      } catch {
        return false
      }
    })
    .map((entry) => entry.name)
    .sort()
}

describe('root test script parity', () => {
  it('gates every sample through the cached turbo graph, not a direct rerun', () => {
    const testScript = rootPackageJson.scripts.test
    expect(testScript).toBeDefined()
    expect(samplesWithTestScript().length).toBeGreaterThan(0)
    expect(testScript).toContain('turbo test')
    expect(testScript).not.toContain('--filter')
    expect(testScript).not.toMatch(/pnpm -C samples\//)
    const workspace = readFileSync(join(rootDir, 'pnpm-workspace.yaml'), 'utf8')
    expect(workspace).toContain('samples/*')
  })
})
