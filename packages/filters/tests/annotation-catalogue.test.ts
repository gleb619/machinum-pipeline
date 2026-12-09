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

/** Each registered FT id and the targets that carry it; a retry keeps every duplicate visible. */
function registeredTargetsById(): Map<string, string[]> {
  const targetsById = new Map<string, string[]>()
  for (const { annotation, targetName } of listAnnotations('filter')) {
    if (!('id' in annotation)) continue
    const targets = targetsById.get(annotation.id) ?? []
    targets.push(targetName)
    targetsById.set(annotation.id, targets)
  }
  return targetsById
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

  it('registers every declared FT id exactly once', () => {
    const targetsById = registeredTargetsById()
    const missingOrDuplicated = [...declaredIds()]
      .map((id) => ({ id, targets: targetsById.get(id) ?? [] }))
      .filter(({ targets }) => targets.length !== 1)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ id, targets }) => `${id} (${targets.length === 0 ? 'missing' : targets.join(', ')})`)
    expect(
      missingOrDuplicated,
      `FT ids declared in packages/filters/src must have exactly one annotation record: ${missingOrDuplicated.join('; ')}`,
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
