import { access, readFile, readdir } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = join(pkgDir, 'server')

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

/** All `@mt/*` specifiers in the router sources, as `file:specifier` pairs. */
async function mtImports(): Promise<string[]> {
  const offenders: string[] = []
  for (const file of await collectFiles(srcDir)) {
    const source = await readFile(file, 'utf8')
    const pattern = /(?:import\s*\(\s*|from\s*|import\s+)(['"])(@mt\/[^'"]+)\1/g
    let match = pattern.exec(source)
    while (match) {
      offenders.push(`${relative(pkgDir, file)} → ${match[2] as string}`)
      match = pattern.exec(source)
    }
  }
  return offenders
}

/** Dependency names in `package.json` (`@mt/*` only, `dependencies` + `devDependencies`). */
async function mtDeps(): Promise<string[]> {
  const pkg = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  return [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})].filter(
    (name) => name.startsWith('@mt/'),
  )
}

describe('router stays standalone (architectural)', () => {
  it('server sources import no @mt/* package', async () => {
    expect(await mtImports()).toEqual([])
  })

  it('package.json declares no @mt/* dependency', async () => {
    expect(await mtDeps()).toEqual([])
  })

  it('vault-reader.ts imports nothing from core paths', async () => {
    const source = await readFile(join(srcDir, 'utils', 'vault-reader.ts'), 'utf8')
    expect(source).not.toMatch(/from\s+['"][^'"]*(packages\/core|\.\.\/core)/)
  })

  it('ships no static dashboard UI', async () => {
    await expect(access(join(pkgDir, 'public'))).rejects.toThrow()
    const pkg = JSON.parse(await readFile(join(pkgDir, 'package.json'), 'utf8')) as {
      files?: string[]
    }
    expect(pkg.files).not.toContain('public')
  })

  it('server sources contain no dashboard or bundled UI wiring', async () => {
    for (const file of await collectFiles(srcDir)) {
      const source = await readFile(file, 'utf8')
      expect(source, relative(pkgDir, file)).not.toMatch(
        /dashboardDir|BundledDashboard|__MT_ROUTER_UI__|dashboardHandler/,
      )
    }
  })

  it('exports the in-process createRouterApp builder', async () => {
    const source = await readFile(join(srcDir, 'standalone.ts'), 'utf8')
    expect(source).toContain('export function createRouterApp')
  })

  it('vault-reader.ts imports only node builtins and local files', async () => {
    const source = await readFile(join(srcDir, 'utils', 'vault-reader.ts'), 'utf8')
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1] as string)
    expect(specifiers.length).toBeGreaterThan(0)
    for (const specifier of specifiers) {
      expect(
        specifier.startsWith('node:') ||
          specifier.startsWith('./') ||
          // `server/constants.ts` is a dependency-free leaf: it keeps the reader standalone.
          specifier === '../constants.js',
        `vault-reader.ts must not import '${specifier}'`,
      ).toBe(true)
    }
  })
})
