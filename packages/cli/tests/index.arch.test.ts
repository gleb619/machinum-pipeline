import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const testDir = dirname(fileURLToPath(import.meta.url))

async function readCliIndex(): Promise<string> {
  return readFile(join(testDir, '..', 'src', 'index.ts'), 'utf-8')
}

describe('CLI command registry (architectural)', () => {
  it('CLI index registers run command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]run['"]/)
    expect(src).toMatch(/runCommand/)
  })

  it('CLI index registers explain command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]explain['"]/)
    expect(src).toMatch(/explainCommand/)
  })

  it('CLI index registers resume command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]resume['"]/)
    expect(src).toMatch(/resumeCommand/)
  })

  it('CLI index registers ls runs command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]ls['"]/)
    expect(src).toMatch(/listRunsCommand/)
    expect(src).toMatch(/['\"]runs['\"]/)
  })

  it('CLI index registers inspect command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]inspect['"]/)
    expect(src).toMatch(/inspectCommand/)
  })

  it('CLI index registers tool command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]tool['"]/)
    expect(src).toMatch(/toolCommand/)
  })

  it('CLI index registers vault command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]vault['"]/)
    expect(src).toMatch(/vaultCommand/)
  })

  it('CLI index registers install command (lazily)', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]install['"]/)
    expect(src).toMatch(/await import\(['"]\.\/commands\/install\.js['"]\)/)
  })

  it('CLI index registers skill command (lazily)', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]skill['"]/)
    expect(src).toMatch(/await import\(['"]\.\/commands\/skill\.js['"]\)/)
  })

  it('CLI index registers agent command (lazily)', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]agent['"]/)
    expect(src).toMatch(/await import\(['"]\.\/commands\/agent\.js['"]\)/)
  })

  it('CLI index registers mcp command (lazily)', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]mcp['"]/)
    expect(src).toMatch(/await import\(['"]\.\/commands\/mcp\.js['"]\)/)
  })

  it('CLI index registers worker command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]worker['"]/)
    expect(src).toMatch(/workerCommand/)
  })

  it('CLI index registers remote sync command', async () => {
    const src = await readCliIndex()
    expect(src).toMatch(/case\s+['"]remote['"]/)
    expect(src).toMatch(/remoteCommand/)
  })
})
