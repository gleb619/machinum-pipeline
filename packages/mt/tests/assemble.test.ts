import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * The publishable `mt` tarball carries no `node_modules`: assemble.mjs copies each built `@mt/*`
 * package into `dist/<name>/` and rewrites the import specifiers to relative paths. A workspace
 * package that `mt` depends on but assemble does not know about stays a bare `@mt/<name>` specifier
 * in the tarball, so the published binary fails to resolve it at runtime — which is exactly how
 * `@mt/plugins` (the `vlt:` / `keepass:` secret backends) would be lost.
 */

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = join(here, '..')
const source = readFileSync(join(pkgDir, 'scripts', 'assemble.mjs'), 'utf8')
const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
  devDependencies?: Record<string, string>
}

/** `@mt/<name>` workspaces the assembled tarball must contain. */
function expectedPackages(): string[] {
  const names = Object.keys(manifest.devDependencies ?? {})
    .filter((name) => name.startsWith('@mt/'))
    .map((name) => name.slice('@mt/'.length))
  // The admin UI ships as dist/ui (built packages/components), not as an @mt/* module.
  return names.filter((name) => name !== 'components').sort()
}

function quotedNames(list: string): string[] {
  return [...list.matchAll(/'([^']+)'/g)].map((match) => match[1] as string).sort()
}

/** Package names `assemble.mjs` copies into `dist/<name>/`. */
function assembledPackages(): string[] {
  const list = /const pkgs = \[([^\]]*)\]/.exec(source)?.[1]
  expect(list, 'assemble.mjs declares a `const pkgs = [...]` list').toBeTruthy()
  return quotedNames(list as string)
}

/** Package names of the specifier-rewrite pattern in `assemble.mjs`. */
function rewrittenPackages(): string[] {
  // The source holds the literal text `@mt\/(name|name|…)`.
  const list = /@mt\\\/\(([^)]+)\)/.exec(source)?.[1]
  expect(list, 'assemble.mjs rewrites @mt/* specifiers by package name').toBeTruthy()
  return (list as string).split('|').sort()
}

/** Rebuilds a `const <name> = /pattern/flags` literal of `assemble.mjs`, so tests use the real one. */
function regexFromSource(name: string): RegExp {
  const line = new RegExp(`^const ${name} =\\s*(/.*/[gimsuy]*)$`, 'm').exec(source)?.[1]
  expect(line, `assemble.mjs keeps ${name} as a single-line regex literal`).toBeTruthy()
  const literal = line as string
  const flags = /[gimsuy]+$/.exec(literal)?.[0] ?? ''
  return new RegExp(literal.slice(1, literal.length - flags.length - 1), flags)
}

describe('mt package assembly (architectural)', () => {
  it('copies every workspace package the umbrella depends on', () => {
    expect(assembledPackages()).toEqual(expectedPackages())
  })

  it('rewrites the specifier of every copied package', () => {
    expect(rewrittenPackages()).toEqual(assembledPackages())
  })

  it('keeps the generated skill text out of the rewrite pass', () => {
    const skip = regexFromSource('skip')
    expect(skip.test('/pkg/dist/cli/generated/skill-content.js')).toBe(true)
    expect(skip.test('/pkg/dist/cli/generated/skill-content.d.ts')).toBe(true)
    expect(skip.test('/pkg/dist/cli/index.js')).toBe(false)
    expect(skip.test('/pkg/dist/plugins/index.js')).toBe(false)

    // docs/SKILL.md tells its readers to `import '@mt/plugins'`, which looks exactly like a
    // side-effect import to the rewrite pattern. Left in the pass, the published binary would print
    // a mangled skill (`mt skill`), so the file must be skipped, not the pattern weakened.
    const skill = readFileSync(join(pkgDir, '..', '..', 'docs', 'SKILL.md'), 'utf8')
    expect(regexFromSource('re').test(skill)).toBe(true)
  })
})
