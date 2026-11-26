import { readFile, readdir } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'server')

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

/** All `@mt/*` imports of the backend sources. */
async function mtImports(): Promise<string[]> {
  const specifiers: string[] = []
  for (const file of await collectFiles(srcDir)) {
    const source = await readFile(file, 'utf8')
    const pattern = /(?:import\s*\(\s*|from\s*|import\s+)(['"])(@mt\/[^'"]+)\1/g
    let match = pattern.exec(source)
    while (match) {
      specifiers.push(match[2] as string)
      match = pattern.exec(source)
    }
  }
  return specifiers
}

describe('backend import layers (architectural)', () => {
  it('imports only @mt/core, @mt/plugins and @mt/router/standalone', async () => {
    // `@mt/core/types.js` is a published subpath of @mt/core (see its package.json exports);
    // the webui uses it for type-only imports of run trace snapshots.
    const allowed = new Set([
      '@mt/core',
      '@mt/core/types.js',
      '@mt/plugins',
      '@mt/router/standalone',
    ])
    const offenders = (await mtImports()).filter((specifier) => !allowed.has(specifier))
    expect(offenders).toEqual([])
  })

  it('never imports @mt/router internals', async () => {
    const offenders = (await mtImports()).filter(
      (specifier) => specifier.startsWith('@mt/router/') && specifier !== '@mt/router/standalone',
    )
    expect(offenders).toEqual([])
  })
})
