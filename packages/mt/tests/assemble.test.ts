import { readFileSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MT_PACKAGES, rewriteMtSpecifiers } from '../scripts/rewrite-specifiers.mjs'

/**
 * The publishable `mt` tarball carries no `node_modules`: assemble.mjs copies each built `@mt/*`
 * package into `dist/<name>/` and rewrites the import specifiers to relative paths. A workspace
 * package that `mt` depends on but assemble does not know about stays a bare `@mt/<name>` specifier
 * in the tarball, so the published binary fails to resolve it at runtime — which is exactly how
 * `@mt/plugins` (the `vlt:` / `keepass:` secret backends) would be lost.
 */

const here = dirname(fileURLToPath(import.meta.url))
const pkgDir = join(here, '..')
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

describe('mt package assembly (architectural)', () => {
  it('copies every workspace package the umbrella depends on', () => {
    expect([...MT_PACKAGES].sort()).toEqual(expectedPackages())
  })
})

describe('rewriteMtSpecifiers', () => {
  const file = join(sep, 'pkg', 'dist', 'cli', 'index.js')

  it('rewrites static, re-export and dynamic-import specifiers to relative paths', () => {
    const source = [
      "import { definePipeline } from '@mt/core'",
      "export * from '@mt/tools'",
      "const filters = await import('@mt/filters')",
      "import { chapterTree } from '@mt/core/domain'",
    ].join('\n')

    const out = rewriteMtSpecifiers(source, file)
    expect(out).toContain("from '../core/index.js'")
    expect(out).toContain("from '../tools/index.js'")
    expect(out).toContain("import('../filters/index.js')")
    expect(out).toContain("from '../core/domain.js'")
  })

  it('rewrites the import() type form in a declaration file', () => {
    const declaration = join(sep, 'pkg', 'dist', 'cli', 'types.d.ts')
    const source = "export type Thing = import('@mt/core').Thing\n"
    expect(rewriteMtSpecifiers(source, declaration)).toContain("import('../core/index.js').Thing")
  })

  it('leaves specifier text inside string and template literals untouched', () => {
    const source = [
      "const prose = \"import '@mt/core' and from '@mt/tools'\"",
      "const template = `import '@mt/plugins'`",
    ].join('\n')

    expect(rewriteMtSpecifiers(source, file)).toBe(source)
  })

  it('keeps the generated skill text intact', () => {
    const skillPath = join(pkgDir, '..', 'cli', 'src', 'generated', 'skill-content.ts')
    const skill = readFileSync(skillPath, 'utf8')
    expect(skill).toContain("import '@mt/plugins'")
    expect(rewriteMtSpecifiers(skill, file)).toBe(skill)
  })

  it('preserves the original quote character', () => {
    const out = rewriteMtSpecifiers('import x from "@mt/core"\n', file)
    expect(out).toBe('import x from "../core/index.js"\n')
  })
})
