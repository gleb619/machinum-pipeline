import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')

function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...sourceFiles(full))
    else if (entry.name.endsWith('.ts')) files.push(full)
  }
  return files
}

describe('@mt/tui import layer', () => {
  it('imports no @mt/* package (HTTP-only client)', () => {
    const offenders = sourceFiles(SRC).filter((file) =>
      /from\s+['"]@mt\//.test(readFileSync(file, 'utf8')),
    )
    expect(offenders).toEqual([])
  })
})
