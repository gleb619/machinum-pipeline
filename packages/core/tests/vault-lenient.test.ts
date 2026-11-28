import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadGlobalContext } from '../src/config.js'
import { setSecret } from '../src/secrets.js'
import type { Vault } from '../src/types.js'
import { loadVault, resolveVaultRef } from '../src/vault.js'

const SECRET = 'sk-or-v1-LENIENTSUPERSECRET9999'

describe('lenient vault loading', () => {
  let dir: string
  const saved: Record<string, string | undefined> = {}

  const remember = (key: string): void => {
    if (!(key in saved)) saved[key] = process.env[key]
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-vault-lenient-'))
    for (const key of ['MT_VAULT', 'MT_HOME', 'MT_SECRETS_PATH', 'MT_SECRETS_PASSWORD']) {
      remember(key)
    }
    process.env.MT_HOME = join(dir, 'home')
    process.env.MT_VAULT = join(dir, 'vault.json')
    process.env.MT_SECRETS_PATH = join(dir, 'secrets.json')
    process.env.MT_SECRETS_PASSWORD = 'test-master'
  })

  afterEach(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    await rm(dir, { recursive: true, force: true })
  })

  async function writeVault(entries: Record<string, unknown>): Promise<void> {
    await writeFile(process.env.MT_VAULT as string, JSON.stringify({ version: 1, entries }))
  }

  it('loadGlobalContext warns and keeps the raw ref for an unresolvable entry', async () => {
    await setSecret({ name: 'ok', secret: SECRET })
    await writeVault({
      ok: { provider: 'openai', apiKey: 'secrets:ok' },
      broken: { provider: 'openrouter', apiKey: 'secrets:missing' },
    })
    const written: string[] = []
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      written.push(String(chunk))
      return true
    })

    try {
      const ctx = await loadGlobalContext(dir)
      expect(ctx.vault?.entries.ok?.apiKey).toBe(SECRET)
      expect(ctx.vault?.entries.broken?.apiKey).toBe('secrets:missing')
      expect(Object.keys(ctx)).not.toContain('vault')

      const warnings = written.filter((line) => line.includes('[WARN]'))
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain('broken')
      expect(warnings[0]).toContain('is not resolved')
      expect(warnings[0]).not.toContain(SECRET)
      expect(written.join('')).not.toContain(SECRET)
    } finally {
      spy.mockRestore()
    }
  })

  it('stays quiet when the secrets store file is absent (optional ref)', async () => {
    await writeVault({ optional: { provider: 'openrouter', apiKey: 'secrets:nowhere' } })
    const written: string[] = []
    const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      written.push(String(chunk))
      return true
    })

    try {
      const ctx = await loadGlobalContext(dir)
      // The raw ref is kept so the entry fails only when a run actually uses it.
      expect(ctx.vault?.entries.optional?.apiKey).toBe('secrets:nowhere')
      expect(written.filter((line) => line.includes('[WARN]'))).toEqual([])
      expect(() => resolveVaultRef(ctx.vault as Vault, 'vault://optional')).toThrow(
        /unresolved secret ref/,
      )
    } finally {
      spy.mockRestore()
    }
  })

  it('strict loadVault still throws on the first unresolvable entry', async () => {
    await writeVault({ broken: { provider: 'openrouter', apiKey: 'secrets:missing' } })

    await expect(loadVault(dir, process.env, { resolveRefs: true })).rejects.toThrow(
      /Vault entry "broken"/,
    )
    await expect(loadVault(dir, process.env, { resolveRefs: true })).rejects.toThrow(
      /Secrets store not found/,
    )
  })

  it('only resolves the requested entries, leaving unrelated refs untouched', async () => {
    await setSecret({ name: 'ok', secret: SECRET })
    await writeVault({
      used: { provider: 'openai', apiKey: 'secrets:ok' },
      unrelated: { provider: 'openrouter', apiKey: 'secrets:missing' },
    })
    const vault = await loadVault(dir, process.env, { only: ['used'] })
    expect(vault.entries.used?.apiKey).toBe(SECRET)
    // Unrelated entry keeps its raw ref and never blocks the load.
    expect(vault.entries.unrelated?.apiKey).toBe('secrets:missing')
  })

  it('onResolveError keeps both apiKey and apiKeys untouched for a failing entry', async () => {
    await setSecret({ name: 'ok', secret: SECRET })
    const failures: Array<[string, string]> = []
    const onResolveError = (name: string, error: Error): void => {
      failures.push([name, error.message])
    }
    const raw: Vault = {
      version: 1,
      entries: {
        mixed: { provider: 'openai', apiKey: 'secrets:ok', apiKeys: ['secrets:missing'] },
        good: { provider: 'openai', apiKey: 'secrets:ok' },
      },
    }
    await writeFile(process.env.MT_VAULT as string, JSON.stringify(raw))
    const lenient = await loadVault(dir, process.env, { onResolveError })
    expect(lenient.entries.mixed?.apiKey).toBe('secrets:ok')
    expect(lenient.entries.mixed?.apiKeys).toEqual(['secrets:missing'])
    expect(lenient.entries.good?.apiKey).toBe(SECRET)
    expect(failures).toHaveLength(1)
    expect(failures[0]?.[0]).toBe('mixed')
    expect(failures[0]?.[1]).toContain('Secrets store entry "missing" not found')
    expect(failures[0]?.[1]).not.toContain(SECRET)
  })
})
