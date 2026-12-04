import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const SRC_DIR = join(ROOT, 'src')
const PALETTE = readFileSync(join(SRC_DIR, 'styles', '_palette.scss'), 'utf8')
const TAILWIND = readFileSync(join(ROOT, 'tailwind.config.js'), 'utf8')

const NON_RAMP_COLORS = new Set(['transparent', 'current', 'inherit', 'white', 'black'])

// Built at runtime so the dark-variant scanner in `theme.test.ts` does not match this file.
const DARK_ANCHOR = ['dark', ': ('].join('')

// Pre-existing drift (T479 scope is rose): these families render unstyled until each is either
// added to the Folio palette or replaced by a semantic family in the component.
const LEGACY_UNDEFINED_FAMILIES = new Set(['amber', 'emerald', 'purple', 'sky', 'teal', 'violet'])

const COLOR_UTILITY =
  /\b(?:bg|text|border|ring|from|to|via|divide|outline|fill|stroke|placeholder|shadow)-([a-z][a-z0-9]*)-(?:950|900|800|700|600|500|400|300|200|100|50)\b/g

function walk(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) files.push(...walk(path))
    else files.push(path)
  }
  return files
}

function anchorsBlock(): string {
  return PALETTE.slice(PALETTE.indexOf('$anchors: ('), PALETTE.indexOf('@function mixc'))
}

function anchorFamilies(theme: 'light' | 'dark'): string[] {
  const block = anchorsBlock()
  const from = theme === 'light' ? block.indexOf('light: (') : block.indexOf(DARK_ANCHOR)
  const body = block.slice(from)
  const limit = theme === 'light' ? body.indexOf(DARK_ANCHOR) : body.length
  const scope = limit === -1 ? body : body.slice(0, limit)
  return [...scope.matchAll(/^ {4}([a-z][a-z0-9]*): \($/gm)].map((match) => match[1] as string)
}

function scaleFamilies(): string[] {
  const body = PALETTE.slice(
    PALETTE.indexOf('@function theme-scales'),
    PALETTE.indexOf('$elevation-spec'),
  )
  const families = [...body.matchAll(/^ {6}([a-z][a-z0-9]*): /gm)].map(
    (match) => match[1] as string,
  )
  return [...new Set(families)]
}

function configRamps(): Map<string, string> {
  const start = TAILWIND.indexOf('colors: {')
  const block = TAILWIND.slice(start, TAILWIND.indexOf('},', start))
  return new Map(
    [...block.matchAll(/^ {6}([a-z]+): ramp\('([a-z]+)'\)/gm)].map((match) => [
      match[1] as string,
      match[2] as string,
    ]),
  )
}

function usedColorFamilies(): Map<string, Set<string>> {
  const byFile = new Map<string, Set<string>>()
  for (const file of walk(SRC_DIR).filter((path) => path.endsWith('.vue'))) {
    const families = new Set<string>()
    for (const match of readFileSync(file, 'utf8').matchAll(COLOR_UTILITY)) {
      families.add(match[1] as string)
    }
    if (families.size > 0) byFile.set(file.slice(ROOT.length + 1), families)
  }
  return byFile
}

describe('palette and Tailwind config', () => {
  it('defines the same anchor families in both themes', () => {
    expect(new Set(anchorFamilies('light'))).toEqual(new Set(anchorFamilies('dark')))
  })

  it('emits a ramp for every anchor family', () => {
    expect(new Set(scaleFamilies())).toEqual(new Set(anchorFamilies('light')))
  })

  it('maps every Tailwind colour family to a ramp of the same name', () => {
    const ramps = configRamps()
    for (const [family, variable] of ramps) expect(variable).toBe(family)

    const configFamilies = new Set([...ramps.keys(), ...NON_RAMP_COLORS])
    expect(configFamilies).toEqual(new Set([...scaleFamilies(), ...NON_RAMP_COLORS]))
  })
})

describe('colour usage', () => {
  it('uses only defined colour families in components', () => {
    const defined = new Set(scaleFamilies())
    const offenders: string[] = []
    for (const [file, families] of usedColorFamilies()) {
      for (const family of families) {
        if (defined.has(family) || LEGACY_UNDEFINED_FAMILIES.has(family)) continue
        offenders.push(`${file}: ${family}`)
      }
    }

    expect(offenders).toEqual([])
  })

  it('tolerates no stale legacy family', () => {
    const used = new Set([...usedColorFamilies().values()].flatMap((families) => [...families]))
    const stale = [...LEGACY_UNDEFINED_FAMILIES].filter((family) => !used.has(family))

    expect(stale).toEqual([])
  })
})
