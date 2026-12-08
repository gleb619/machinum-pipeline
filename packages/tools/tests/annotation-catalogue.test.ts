import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listAnnotations } from '@mt/core'
import { describe, expect, it } from 'vitest'
import '../src/index.js'

const PACKAGES_DIR = fileURLToPath(new URL('../../', import.meta.url))
const TL_INDEX_DOC = fileURLToPath(
  new URL('../../../docs/steering/tools/tl-index.md', import.meta.url),
)
const TL_LITERAL = /'TL\d{3,}'/g
const PLANNED_TOOL_LIMIT = 116

/**
 * Declared ids that intentionally have no `tool()` annotation of their own. Their planned tool
 * is covered by another shipped tool through `meta.alsoCovers` (see docs/steering/tools/tl-index.md).
 */
const COVERED_BY_ANOTHER_TOOL: ReadonlyMap<string, string> = new Map([
  ['TL002', 'trim-whitespace — covered by text-normalizer'],
  ['TL011', 'check-markdown-links — covered by chapter-validator'],
  ['TL016', 'normalize-line-endings — covered by text-normalizer'],
  ['TL062', 'shared normalization step — covered by text-normalizer and chapter-validator'],
  ['TL071', 'link check — covered by chapter-validator'],
])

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

function packageSourceFiles(): string[] {
  const files: string[] = []
  for (const entry of readdirSync(PACKAGES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const src = join(PACKAGES_DIR, entry.name, 'src')
    if (existsSync(src)) files.push(...sourceFiles(src))
  }
  return files
}

function declaredIds(): Set<string> {
  const ids = new Set<string>()
  for (const path of packageSourceFiles()) {
    for (const [literal] of readFileSync(path, 'utf-8').matchAll(TL_LITERAL)) {
      if (literal !== undefined) ids.add(literal.slice(1, -1))
    }
  }
  return ids
}

function registeredIds(): Set<string> {
  const ids = new Set<string>()
  for (const { annotation } of listAnnotations('tool')) {
    if ('id' in annotation) ids.add(annotation.id)
  }
  return ids
}

/** Planned-spec ids in TL001–TL116, split into own ids and ids covered through `alsoCovers`. */
function plannedToolCounts(): { own: Set<string>; covered: Set<string> } {
  const own = new Set<string>()
  const covered = new Set<string>()
  for (const { annotation } of listAnnotations('tool')) {
    if (!('id' in annotation)) continue
    const number = Number(/^TL(\d+)$/.exec(annotation.id)?.[1])
    if (number >= 1 && number <= PLANNED_TOOL_LIMIT) own.add(annotation.id)
    const alsoCovers = annotation.meta.alsoCovers
    if (!Array.isArray(alsoCovers)) continue
    for (const id of alsoCovers) {
      if (typeof id !== 'string') continue
      const coveredNumber = Number(/^TL(\d+)$/.exec(id)?.[1])
      if (coveredNumber >= 1 && coveredNumber <= PLANNED_TOOL_LIMIT) covered.add(id)
    }
  }
  for (const id of own) covered.delete(id)
  return { own, covered }
}

describe('TL annotation catalogue', () => {
  it('registers every declared TL id', () => {
    const registered = registeredIds()
    const missing = [...declaredIds()]
      .filter((id) => !registered.has(id) && !COVERED_BY_ANOTHER_TOOL.has(id))
      .sort()
    expect(
      missing,
      `TL ids declared in packages/*/src but absent from \`pnpm annotations --kind tool\`: ${missing.join(', ')}`,
    ).toEqual([])
  })

  it('lists no TL id that the sources do not declare', () => {
    const declared = declaredIds()
    const phantom = [...registeredIds()].filter((id) => !declared.has(id)).sort()
    expect(
      phantom,
      `TL ids in \`pnpm annotations --kind tool\` with no source declaration: ${phantom.join(', ')}`,
    ).toEqual([])
  })

  it('keeps the covered-by allowlist accurate', () => {
    const declared = declaredIds()
    const registered = registeredIds()
    for (const [id, reason] of COVERED_BY_ANOTHER_TOOL) {
      expect(
        declared.has(id),
        `${id} (${reason}) is no longer declared; remove it from the allowlist`,
      ).toBe(true)
      expect(
        registered.has(id),
        `${id} (${reason}) now has its own tool annotation; remove it from the allowlist`,
      ).toBe(false)
    }
  })

  it('keeps the tl-index realized counts equal to the catalogue', () => {
    const { own, covered } = plannedToolCounts()
    const realized = own.size + covered.size
    const text = readFileSync(TL_INDEX_DOC, 'utf-8').replaceAll(/\s+/g, ' ')
    const match =
      /\*\*(\d+) of the (\d+) planned tools are already realized\*\* — (\d+) shipped under their own TL id, (\d+) covered by another shipped tool \(([^)]*)\)\. The remaining (\d+) are unimplemented\./.exec(
        text,
      )
    expect(match, 'tl-index.md has no realized-counts sentence').not.toBeNull()
    if (!match) return
    const [, realizedText, totalText, shippedText, coveredText, coveredList, remainingText] = match
    expect(realizedText).toBe(String(realized))
    expect(totalText).toBe(String(PLANNED_TOOL_LIMIT))
    expect(shippedText).toBe(String(own.size))
    expect(coveredText).toBe(String(covered.size))
    expect(coveredList).toBe([...covered].sort().join(', '))
    expect(remainingText).toBe(String(PLANNED_TOOL_LIMIT - realized))
  })
})
