import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = join(__dirname, 'clean-tsbuildinfo.ts')
const TSX = join(__dirname, '..', 'node_modules', '.bin', 'tsx')

function run(root: string): { code: number; output: string } {
  const result = spawnSync(TSX, [SCRIPT, root], { encoding: 'utf8' })
  return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` }
}

describe('clean-tsbuildinfo', () => {
  let root: string

  function write(rel: string, text: string): void {
    const abs = join(root, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, text)
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'clean-tsbuildinfo-'))
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('removes a build info naming a deleted file and keeps a fresh one', () => {
    write('packages/components/src/live.ts', 'export const live = true\n')
    write(
      'packages/components/tsconfig.tsbuildinfo',
      JSON.stringify({ fileNames: ['src/live.ts', 'src/removed.test.ts'] }),
    )
    write('samples/sample1-tutorial/index.ts', 'export {}\n')
    write(
      'samples/sample1-tutorial/tsconfig.tsbuildinfo',
      JSON.stringify({ fileInfos: [{ name: './index.ts' }] }),
    )

    const result = run(root)

    expect(result.code).toBe(0)
    expect(result.output).toContain('packages/components/tsconfig.tsbuildinfo')
    expect(existsSync(join(root, 'packages/components/tsconfig.tsbuildinfo'))).toBe(false)
    expect(existsSync(join(root, 'samples/sample1-tutorial/tsconfig.tsbuildinfo'))).toBe(true)
  }, 30_000)

  it('removes an unreadable build info as well', () => {
    write('packages/components/tsconfig.mine.tsbuildinfo', '{ not json')

    const result = run(root)

    expect(result.code).toBe(0)
    expect(existsSync(join(root, 'packages/components/tsconfig.mine.tsbuildinfo'))).toBe(false)
  }, 30_000)

  it('leaves the tree untouched when there is no build info', () => {
    write('packages/components/src/live.ts', 'export const live = true\n')

    const result = run(root)

    expect(result.code).toBe(0)
    expect(result.output).toBe('')
  }, 30_000)
})
