import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

/**
 * Bare `writeFile` / `writeFileSync`: the import binding, a renamed binding
 * (`writeFile: fsWriteFile`) and the `fs.writeFile` member call. `atomicWriteFile`
 * never matches because its capital `W` breaks the literal.
 */
const BARE_WRITE = /(?<![\w$])writeFile(?:Sync)?\b/

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await collectFiles(path)))
    else if (entry.name.endsWith('.ts')) files.push(path)
  }
  return files
}

describe('atomic file writes (architectural)', () => {
  it('writes every file through atomicWriteFile (temp-then-rename)', async () => {
    const offenders: string[] = []
    for (const file of await collectFiles(srcDir)) {
      const source = await readFile(file, 'utf8')
      if (BARE_WRITE.test(source)) offenders.push(relative(srcDir, file))
    }
    expect(offenders).toEqual([])
  })

  it('keeps the guard honest: the pattern rejects the bare writer it guards against', () => {
    expect(BARE_WRITE.test("await writeFile(path, 'x')")).toBe(true)
    expect(BARE_WRITE.test("import { writeFile } from 'node:fs/promises'")).toBe(true)
    expect(BARE_WRITE.test('fs.writeFileSync(path, body)')).toBe(true)
    expect(
      BARE_WRITE.test("const { writeFile: fsWriteFile } = await import('node:fs/promises')"),
    ).toBe(true)
    expect(BARE_WRITE.test("await atomicWriteFile(path, 'x')")).toBe(false)
    expect(BARE_WRITE.test("await appendFile(logFile, line, 'utf-8')")).toBe(false)
    expect(BARE_WRITE.test("createWriteStream(file, { flags: 'a' })")).toBe(false)
  })
})
