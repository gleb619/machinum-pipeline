import { chmod, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { redact } from '../server/utils/redact.js'
import {
  DEFAULT_SECRET_PASSWORD,
  DEFAULT_SECRET_WARNING,
  resetSecretStoreState,
  resolveSecretValue,
} from '../server/utils/secrets.js'
import {
  readVaultEntries,
  readVaultEntriesAsync,
  vaultSignature,
} from '../server/utils/vault-reader.js'

import { encryptFixture } from './helpers/secrets-fixture.js'

const MASTER = 'test-secrets-master-password'
const SECRET = 'sk-or-v1-ROUTERSECRET1234'

describe('router secrets', () => {
  let dir: string
  let vaultFile: string
  let storePath: string
  const saved: Record<string, string | undefined> = {}

  const writeVault = async (entries: unknown, bump = 0) => {
    await writeFile(vaultFile, JSON.stringify({ version: 1, entries }))
    const t = new Date(Date.now() + bump)
    await utimes(vaultFile, t, t)
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-router-secrets-'))
    vaultFile = join(dir, 'vault.json')
    storePath = join(dir, 'secrets.json')
    for (const key of [
      'MT_VAULT',
      'MT_SECRETS_PATH',
      'MT_SECRETS_PASSWORD',
      'MT_SECRETS',
      'MT_HOME',
      'MT_PROJECT_ROOT',
    ]) {
      saved[key] = process.env[key]
    }
    process.env.MT_VAULT = vaultFile
    process.env.MT_SECRETS_PATH = storePath
    process.env.MT_SECRETS_PASSWORD = MASTER
    process.env.MT_HOME = dir
    process.env.MT_PROJECT_ROOT = dir
    Reflect.deleteProperty(process.env, 'MT_SECRETS')
    await writeFile(storePath, encryptFixture({ 'OpenRouter-Key': { secret: SECRET } }, MASTER), {
      mode: 0o600,
    })
    resetSecretStoreState()
  })

  afterEach(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    resetSecretStoreState()
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('resolves secrets refs in the sync reader without writing values back', async () => {
    await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets:OpenRouter-Key' } })
    expect(readVaultEntries([vaultFile]).a?.apiKey).toBe(SECRET)
    expect(await readFile(vaultFile, 'utf-8')).toContain('secrets:OpenRouter-Key')
    expect(await readFile(vaultFile, 'utf-8')).not.toContain(SECRET)
  })

  it('resolves secrets refs in the async reader too', async () => {
    await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets://OpenRouter-Key' } })
    expect((await readVaultEntriesAsync([vaultFile])).a?.apiKey).toBe(SECRET)
  })

  it('changes the hot-reload signature when the store changes', async () => {
    await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets:OpenRouter-Key' } })
    const before = vaultSignature([vaultFile])

    await writeFile(
      storePath,
      encryptFixture({ 'OpenRouter-Key': { secret: 'sk-or-v1-UPDATED' } }, MASTER),
      { mode: 0o600 },
    )
    const t = new Date(Date.now() + 5000)
    await utimes(storePath, t, t)
    resetSecretStoreState()

    expect(vaultSignature([vaultFile])).not.toBe(before)
  })

  it('MT_SECRETS=false passes refs through', async () => {
    process.env.MT_SECRETS = 'false'
    await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets:OpenRouter-Key' } })
    expect(readVaultEntries([vaultFile]).a?.apiKey).toBe('secrets:OpenRouter-Key')
    expect((await readVaultEntriesAsync([vaultFile])).a?.apiKey).toBe('secrets:OpenRouter-Key')
  })

  it('names the failing entry and never leaks the password or secret', async () => {
    process.env.MT_SECRETS_PASSWORD = 'wrong-password'
    await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets:OpenRouter-Key' } })
    const err = await readVaultEntriesAsync([vaultFile]).catch((e: Error) => e)
    expect((err as Error).message).toContain('Vault entry "a"')
    expect((err as Error).message).toContain('wrong master password')
    expect((err as Error).message).not.toContain('wrong-password')
    expect((err as Error).message).not.toContain(SECRET)
  })

  it('rejects unsupported KDF parameters before decrypting', async () => {
    const raw = JSON.parse(await readFile(storePath, 'utf-8')) as Record<string, unknown>
    await writeFile(storePath, JSON.stringify({ ...raw, n: 32768 }), { mode: 0o600 })
    resetSecretStoreState()
    await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets:OpenRouter-Key' } })
    const err = await readVaultEntriesAsync([vaultFile]).catch((e: Error) => e)
    expect((err as Error).message).toContain('unsupported scrypt parameters')
    expect((err as Error).message).not.toContain(SECRET)
  })

  it('redacts secrets refs', () => {
    expect(redact('failed for secrets:OpenRouter-Key and secrets://Other/Key')).not.toContain(
      'OpenRouter-Key',
    )
  })

  it('falls back to the built-in default password and warns once', async () => {
    Reflect.deleteProperty(process.env, 'MT_SECRETS_PASSWORD')
    Reflect.deleteProperty(process.env, 'MT_SECRETS_PASSWORD_FILE')
    await writeFile(
      storePath,
      encryptFixture({ 'OpenRouter-Key': { secret: SECRET } }, DEFAULT_SECRET_PASSWORD),
    )
    resetSecretStoreState()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets:OpenRouter-Key' } })
    expect(readVaultEntries([vaultFile]).a?.apiKey).toBe(SECRET)
    expect(readVaultEntries([vaultFile]).a?.apiKey).toBe(SECRET)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toBe(DEFAULT_SECRET_WARNING)
  })
  it('reads a v3 store with two keys and secrets under different kids', async () => {
    await writeFile(
      storePath,
      encryptFixture(
        { one: { secret: 'alpha', kid: 'k1' }, two: { secret: 'beta', kid: 'prod' } },
        MASTER,
      ),
    )
    resetSecretStoreState()
    await writeVault({
      a: { provider: 'openrouter', apiKey: 'secrets:one' },
      b: { provider: 'openrouter', apiKey: 'secrets:two' },
    })
    const entries = readVaultEntries([vaultFile])
    expect(entries.a?.apiKey).toBe('alpha')
    expect(entries.b?.apiKey).toBe('beta')
  })

  it(
    'reads a store written, re-keyed and rotated by core (shared v3 format)',
    { timeout: 20_000 },
    async () => {
      // Non-literal specifier: Vitest still resolves and loads the core source, but TypeScript
      // must not pull `packages/core/src` into the router program (the router has zero @mt/* deps).
      const coreSpecifier = '../../core/src/secrets.ts'
      const core = await import(/* @vite-ignore */ coreSpecifier)
      const coreEnv = { MT_SECRETS_PATH: storePath, MT_SECRETS_PASSWORD: MASTER }
      const NEW = 'router-compat-new-master'
      await rm(storePath)
      core.resetSecretStoreCache()
      await core.setSecret({ name: 'one', secret: 'alpha' }, {}, coreEnv)
      await core.generateSecretKey({ kid: 'prod' }, coreEnv)
      await core.setSecret({ name: 'two', secret: 'beta' }, {}, coreEnv)
      await core.rekeySecretStore({ newPassword: NEW }, coreEnv)
      await core.rotateSecret(
        { name: 'one', secret: 'alpha-2' },
        {},
        { ...coreEnv, MT_SECRETS_PASSWORD: NEW },
      )
      process.env.MT_SECRETS_PASSWORD = NEW
      resetSecretStoreState()
      await writeVault({
        a: { provider: 'openrouter', apiKey: 'secrets:one' },
        b: { provider: 'openrouter', apiKey: 'secrets:two' },
      })
      const entries = readVaultEntries([vaultFile])
      expect(entries.a?.apiKey).toBe('alpha-2')
      expect(entries.b?.apiKey).toBe('beta')

      process.env.MT_SECRETS_PASSWORD = MASTER
      resetSecretStoreState()
      await writeVault({ a: { provider: 'openrouter', apiKey: 'secrets:one' } }, 5)
      expect(() => readVaultEntries([vaultFile])).toThrow('wrong master password')
    },
  )
})

describe('router secrets master key resolution', () => {
  let dir: string
  const saved: Record<string, string | undefined> = {}
  const keys = [
    'MT_VAULT',
    'MT_SECRETS_PATH',
    'MT_SECRETS_PASSWORD',
    'MT_SECRETS_PASSWORD_FILE',
    'MT_SECRETS',
    'MT_HOME',
    'MT_PROJECT_ROOT',
  ]

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-router-masterkey-'))
    for (const key of keys) {
      saved[key] = process.env[key]
      Reflect.deleteProperty(process.env, key)
    }
    await mkdir(join(dir, 'project', '.mt'), { recursive: true })
    await mkdir(join(dir, 'home'), { recursive: true })
    process.env.MT_PROJECT_ROOT = join(dir, 'project')
    process.env.MT_HOME = join(dir, 'home')
    process.env.MT_SECRETS_PATH = join(dir, 'secrets.json')
    resetSecretStoreState()
  })

  afterEach(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    resetSecretStoreState()
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  const resolveWith = (name = 'K') => resolveSecretValue(`secrets:${name}`)

  it('uses project key, then user key, before the default; env wins over both', async () => {
    const projectKey = join(dir, 'project', '.mt', 'master.key')
    const userKey = join(dir, 'home', 'master.key')
    await writeFile(projectKey, 'project-key\n', { mode: 0o600 })
    await writeFile(userKey, 'user-key\n', { mode: 0o600 })
    const store = (pw: string) =>
      writeFile(
        process.env.MT_SECRETS_PATH as string,
        encryptFixture({ K: { secret: 'S1' } }, pw),
        {
          mode: 0o600,
        },
      )

    await store('project-key')
    expect(resolveWith()).toBe('S1')

    await rm(projectKey)
    resetSecretStoreState()
    await store('user-key')
    expect(resolveWith()).toBe('S1')

    process.env.MT_SECRETS_PASSWORD = 'env-pw'
    resetSecretStoreState()
    await store('env-pw')
    expect(resolveWith()).toBe('S1')
  })

  it('warns on a group-readable key file and tells how to generate one when defaulting', async () => {
    const projectKey = join(dir, 'project', '.mt', 'master.key')
    await writeFile(projectKey, 'project-key\n')
    await chmod(projectKey, 0o644)
    await writeFile(
      process.env.MT_SECRETS_PATH as string,
      encryptFixture({ K: { secret: 'S1' } }, 'project-key'),
      { mode: 0o600 },
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(resolveWith()).toBe('S1')
    expect(String(warn.mock.calls[0]?.[0])).toContain('chmod 600')
    expect(DEFAULT_SECRET_WARNING).toContain('mt vault master-key generate')
  })
})
