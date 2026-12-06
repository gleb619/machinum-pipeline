import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
const PACKAGE_DIR = join(ROOT, 'packages', 'chrome')
const BUILD_INFO = join(PACKAGE_DIR, 'tsconfig.build.tsbuildinfo')
const DECLARATION = join(PACKAGE_DIR, 'dist', 'tab-target.d.ts')

function runScript(script: string): void {
  execFileSync('pnpm', ['run', script], { cwd: PACKAGE_DIR, stdio: 'pipe' })
}

describe('package clean + build', () => {
  it('emits dist again after clean dropped the build info', { timeout: 120_000 }, () => {
    rmSync(BUILD_INFO, { force: true })
    runScript('build')
    expect(existsSync(DECLARATION), 'first build must emit the declaration').toBe(true)

    runScript('clean')
    expect(existsSync(BUILD_INFO), 'clean must drop the build info').toBe(false)

    runScript('build')
    expect(existsSync(DECLARATION), 'build after clean must emit the declaration').toBe(true)
  })
})
