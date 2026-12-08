import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listAnnotations } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url))
const FT_LITERAL = /'FT\d{3,}'/g

function sourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'generated') continue
      files.push(...sourceFiles(path))
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue
    files.push(path)
  }
  return files
}

function declaredIds(): Set<string> {
  const ids = new Set<string>()
  for (const path of sourceFiles(SRC_DIR)) {
    for (const [literal] of readFileSync(path, 'utf-8').matchAll(FT_LITERAL)) {
      if (literal !== undefined) ids.add(literal.slice(1, -1))
    }
  }
  return ids
}

function registeredIds(): Set<string> {
  const ids = new Set<string>()
  for (const { annotation } of listAnnotations('filter')) {
    if ('id' in annotation) ids.add(annotation.id)
  }
  return ids
}

describe('FT annotation catalogue', () => {
  it('registers every declared FT id', () => {
    const registered = registeredIds()
    const missing = [...declaredIds()].filter((id) => !registered.has(id)).sort()
    expect(
      missing,
      `FT ids declared in packages/filters/src but absent from \`pnpm annotations --kind filter\`: ${missing.join(', ')}`,
    ).toEqual([])
  })

  it('lists no FT id that the sources do not declare', () => {
    const declared = declaredIds()
    const phantom = [...registeredIds()].filter((id) => !declared.has(id)).sort()
    expect(
      phantom,
      `FT ids in \`pnpm annotations --kind filter\` with no source declaration: ${phantom.join(', ')}`,
    ).toEqual([])
  })
})
