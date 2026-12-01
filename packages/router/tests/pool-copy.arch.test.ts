import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const pkgDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const routerPool = join(pkgDir, 'server', 'utils', 'openrouter-pool.ts')
const toolsPool = join(pkgDir, '..', 'tools', 'src', 'core', 'openrouter-pool.ts')

/**
 * Strip comments, blank lines and trailing whitespace, and cut the tools-only tail
 * (`applyPoolError` / `sharedPoolFor`, between `import { createHash }` and the
 * `OpenRouterPoolSupplier` block) so both copies reduce to the shared class text.
 */
function normalize(source: string): string {
  return source
    .replace(/import \{ createHash \}[\s\S]*?(?=\/\*\*\s*\n\s*\* Lazy supplier)/, '')
    .replace(/\/\*\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, '').trimEnd())
    .filter((line) => line.trim().length > 0)
    .join('\n')
}

describe('openrouter-pool copy stays in sync (architectural)', () => {
  it('router copy matches packages/tools/src/core/openrouter-pool.ts', () => {
    const router = normalize(readFileSync(routerPool, 'utf8'))
    const tools = normalize(readFileSync(toolsPool, 'utf8'))
    expect(
      router,
      'OpenRouterPool/OpenRouterPoolSupplier diverged between packages/router/server/utils/openrouter-pool.ts ' +
        'and packages/tools/src/core/openrouter-pool.ts — copy the class bodies from tools to router ' +
        '(router is a deliberate hand-synced copy, see its header comment)',
    ).toBe(tools)
  })
})
