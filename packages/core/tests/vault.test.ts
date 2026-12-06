import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { execFileMock } = vi.hoisted(() => ({ execFileMock: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: execFileMock }))

import { loadGlobalContext } from '../src/config.js'
import { setSecret } from '../src/secrets.js'
import type { Vault } from '../src/types.js'
import {
  findPlaintextKeys,
  isSecretRef,
  loadVault,
  maskVault,
  parseVaultRef,
  resolveVaultRef,
  saveVault,
} from '../src/vault.js'

const SECRET = 'sk-or-v1-SUPERSECRETVALUE1234'

describe('vault', () => {
  let dir: string
  let home: string
  let env: Record<string, string>

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-vault-'))
    home = join(dir, 'home')
    await mkdir(join(dir, 'proj', '.mt'), { recursive: true })
    await mkdir(home, { recursive: true })
    env = { MT_HOME: home }
    execFileMock.mockReset()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const write = (path: string, entries: Record<string, unknown>) =>
    writeFile(path, JSON.stringify({ version: 1, entries }))

  it('parses refs', () => {
    expect(parseVaultRef('vault://a')).toEqual({ entry: 'a' })
    expect(parseVaultRef('vault://a/llama3:8b')).toEqual({ entry: 'a', model: 'llama3:8b' })
    expect(parseVaultRef('@vault/a/openai/gpt-4o')).toEqual({ entry: 'a', model: 'openai/gpt-4o' })
    expect(parseVaultRef('openai/gpt-4o')).toBeUndefined()
    expect(parseVaultRef('vault://')).toBeUndefined()
  })

  it('missing files give empty vault', async () => {
    expect(await loadVault(join(dir, 'proj'), env)).toEqual({ version: 1, entries: {} })
  })

  it('project overrides user by name', async () => {
    await write(join(home, 'vault.json'), {
      a: { provider: 'ollama', baseUrl: 'http://user' },
      b: { provider: 'openai' },
    })
    await write(join(dir, 'proj', '.mt', 'vault.json'), {
      a: { provider: 'ollama', baseUrl: 'http://project' },
    })
    const v = await loadVault(join(dir, 'proj'), env)
    expect(v.entries.a?.baseUrl).toBe('http://project')
    expect(v.entries.b?.provider).toBe('openai')
  })

  describe('ancestor vaults (nested run root)', () => {
    const sampleLayout = async (): Promise<{ repo: string; run: string }> => {
      const repo = join(dir, 'repo')
      const run = join(repo, 'samples', 'sample2-practical')
      await mkdir(join(repo, '.git'), { recursive: true })
      await mkdir(join(repo, '.mt'), { recursive: true })
      await mkdir(join(run, '.mt'), { recursive: true })
      return { repo, run }
    }

    it('finds the repository vault from a nested run root', async () => {
      const { repo, run } = await sampleLayout()
      await write(join(repo, '.mt', 'vault.json'), {
        gpu: { provider: 'ollama', baseUrl: 'http://gpu' },
      })
      const v = await loadVault(run, env)
      expect(v.entries.gpu?.baseUrl).toBe('http://gpu')
    })

    it('nearer project vault beats a farther one; project beats user', async () => {
      const { repo, run } = await sampleLayout()
      await write(join(home, 'vault.json'), {
        a: { provider: 'ollama', baseUrl: 'http://user' },
        b: { provider: 'ollama', baseUrl: 'http://user' },
        c: { provider: 'ollama', baseUrl: 'http://user' },
      })
      await write(join(repo, '.mt', 'vault.json'), {
        a: { provider: 'ollama', baseUrl: 'http://repo' },
        b: { provider: 'ollama', baseUrl: 'http://repo' },
      })
      await write(join(run, '.mt', 'vault.json'), {
        a: { provider: 'ollama', baseUrl: 'http://run' },
      })
      const v = await loadVault(run, env)
      expect(v.entries.a?.baseUrl).toBe('http://run')
      expect(v.entries.b?.baseUrl).toBe('http://repo')
      expect(v.entries.c?.baseUrl).toBe('http://user')
    })

    it('unknown entry error names the searched paths', async () => {
      const { repo, run } = await sampleLayout()
      await write(join(repo, '.mt', 'vault.json'), { gpu: { provider: 'ollama' } })
      const v = await loadVault(run, env)
      const err = (() => {
        try {
          resolveVaultRef(v, 'vault://missing')
        } catch (e) {
          return e as Error
        }
        return undefined
      })()
      expect(err?.message).toContain('Available entries: gpu')
      expect(err?.message).toContain(join(home, 'vault.json'))
      expect(err?.message).toContain(join(repo, '.mt', 'vault.json'))
      expect(err?.message).toContain(join(run, '.mt', 'vault.json'))
    })
  })

  it('MT_VAULT overrides everything', async () => {
    await write(join(home, 'vault.json'), { a: { provider: 'ollama' } })
    const custom = join(dir, 'custom.json')
    await write(custom, { z: { provider: 'custom' } })
    const v = await loadVault(join(dir, 'proj'), { ...env, MT_VAULT: custom })
    expect(Object.keys(v.entries)).toEqual(['z'])
  })

  it('masks secrets', () => {
    const vault: Vault = {
      version: 1,
      entries: {
        a: {
          provider: 'openrouter',
          apiKey: SECRET,
          apiKeys: [SECRET],
          headers: { Authorization: `Bearer ${SECRET}` },
        },
      },
    }
    const masked = maskVault(vault)
    expect(masked.entries.a?.apiKey).toBe('sk-…1234')
    expect(JSON.stringify(masked)).not.toContain('SUPERSECRET')
    expect(vault.entries.a?.apiKey).toBe(SECRET)
  })

  it('errors name file and entry but not secrets', async () => {
    const p = join(dir, 'proj', '.mt', 'vault.json')
    await write(p, { bad: { provider: 'nope', apiKey: SECRET } })
    const err = await loadVault(join(dir, 'proj'), env).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toContain(p)
    expect((err as Error).message).toContain('bad')
    expect((err as Error).message).not.toContain('SUPERSECRET')

    await write(p, { bad: { provider: 'openai', apiKey: 42 } })
    await expect(loadVault(join(dir, 'proj'), env)).rejects.toThrow(/"apiKey" must be a string/)

    await writeFile(p, `{"version":1, "apiKey": "${SECRET}" oops`)
    const bad = await loadVault(join(dir, 'proj'), env).catch((e: Error) => e)
    expect((bad as Error).message).toContain('malformed JSON')
    expect((bad as Error).message).not.toContain('SUPERSECRET')
  })

  it('resolves refs with defaultModel and validates models', () => {
    const vault: Vault = {
      version: 1,
      entries: {
        o: { provider: 'ollama', models: ['m1', 'x/m2'], defaultModel: 'm1', apiKey: SECRET },
      },
    }
    expect(resolveVaultRef(vault, 'vault://o').model).toBe('m1')
    expect(resolveVaultRef(vault, '@vault/o/x/m2').model).toBe('x/m2')
    expect(resolveVaultRef(vault, 'vault://o').name).toBe('o')
    expect(() => resolveVaultRef(vault, 'vault://nope')).toThrow(/Available entries: o/)
    expect(() => resolveVaultRef(vault, 'vault://o/zzz')).toThrow(/Available models: m1, x\/m2/)
    try {
      resolveVaultRef(vault, 'vault://o/zzz')
    } catch (e) {
      expect((e as Error).message).not.toContain('SUPERSECRET')
    }
  })

  it('saves atomically with mode 0600', async () => {
    const p = join(dir, 'out', 'vault.json')
    await saveVault(p, { version: 1, entries: { a: { provider: 'ollama' } } })
    expect((await stat(p)).mode & 0o777).toBe(0o600)
    expect(await readdir(join(dir, 'out'))).toEqual(['vault.json'])
    expect((await loadVault(dir, { MT_VAULT: p })).entries.a?.provider).toBe('ollama')
  })

  it('global context carries vault but excludes it from serialization', async () => {
    const saved = process.env.MT_VAULT
    const p = join(dir, 'v.json')
    await write(p, { a: { provider: 'openai', apiKey: 'secrets:a' } })
    process.env.MT_VAULT = p
    const savedSecrets = { path: process.env.MT_SECRETS_PATH, pw: process.env.MT_SECRETS_PASSWORD }
    process.env.MT_SECRETS_PATH = join(dir, 'store.secrets.json')
    process.env.MT_SECRETS_PASSWORD = 'test-master'
    await setSecret({ name: 'a', secret: SECRET })
    try {
      const ctx = await loadGlobalContext(join(dir, 'proj'))
      expect(ctx.vault?.entries.a?.apiKey).toBe(SECRET)
      expect(JSON.stringify(ctx)).not.toContain('SUPERSECRET')
      expect(Object.keys(ctx)).not.toContain('vault')
      expect(JSON.stringify({ ...ctx })).not.toContain('SUPERSECRET')
    } finally {
      if (saved === undefined) Reflect.deleteProperty(process.env, 'MT_VAULT')
      else process.env.MT_VAULT = saved
      for (const [key, value] of [
        ['MT_SECRETS_PATH', savedSecrets.path],
        ['MT_SECRETS_PASSWORD', savedSecrets.pw],
      ] as const) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
      }
    }
  })

  describe('plaintext keys', () => {
    const writeMixed = async (): Promise<void> => {
      const p = join(dir, 'proj', '.mt', 'vault.json')
      await write(p, {
        good: { provider: 'ollama', baseUrl: 'http://good' },
        leaky: { provider: 'openai', apiKey: SECRET },
      })
    }

    it('keeps a plaintext entry at load and throws only when it is resolved', async () => {
      await writeMixed()
      const reported: string[] = []
      const v = await loadVault(join(dir, 'proj'), env, {
        onResolveError: (name) => reported.push(name),
      })
      expect(reported).toEqual(['leaky'])
      expect(v.entries.good?.baseUrl).toBe('http://good')
      // The raw value is kept so the entry fails loudly only when a run uses it.
      expect(v.entries.leaky?.apiKey).toBe(SECRET)

      expect(resolveVaultRef(v, 'vault://good').name).toBe('good')
      const err = (() => {
        try {
          resolveVaultRef(v, 'vault://leaky')
        } catch (e) {
          return e as Error
        }
        return undefined
      })()
      expect(err?.message).toContain('entry "leaky"')
      expect(err?.message).toContain('plaintext apiKey')
      expect(err?.message).toContain('secrets:<name>')
      expect(err?.message).not.toContain('SUPERSECRET')
    })

    it('warns once at load when no resolve-error callback is given', async () => {
      await writeMixed()
      const written: string[] = []
      const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        written.push(String(chunk))
        return true
      })

      try {
        const v = await loadVault(join(dir, 'proj'), env)
        expect(v.entries.good?.baseUrl).toBe('http://good')
        const warnings = written.filter((line) => line.includes('[WARN]'))
        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('leaky')
        expect(warnings[0]).not.toContain('SUPERSECRET')
      } finally {
        spy.mockRestore()
      }
    })

    it('keeps a plaintext member of apiKeys[] and rejects it on resolve', async () => {
      const p = join(dir, 'proj', '.mt', 'vault.json')
      await write(p, { pool: { provider: 'openai', apiKeys: ['secrets:ok', SECRET] } })
      const v = await loadVault(join(dir, 'proj'), env, { onResolveError: () => {} })
      expect(() => resolveVaultRef(v, 'vault://pool')).toThrow(/apiKeys\[1\]/)
      expect(() => resolveVaultRef(v, 'vault://pool')).not.toThrow(SECRET)
    })

    it('treats vlt:/keepass:/secrets: values as refs', () => {
      for (const ref of ['vlt:a', 'keepass:b', 'secrets:c']) expect(isSecretRef(ref)).toBe(true)
      expect(isSecretRef(SECRET)).toBe(false)
      expect(isSecretRef('')).toBe(false)
    })
  })
})
