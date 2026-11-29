import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SECRET_PASSWORD,
  DEFAULT_SECRET_WARNING,
  createSecretStore,
  defaultSecretStorePath,
  getSecret,
  isStoreRef,
  listSecretEntries,
  resetSecretDefaultWarning,
  resetSecretStoreCache,
  resolveSecretValue,
  secretsCredentialsConfigured,
  setSecret,
} from '../src/secrets.js'
import { loadVault, saveVault } from '../src/vault.js'

const MASTER = 'test-secrets-master-password'
const SECRET = 'sk-or-v1-SECRET1234'

describe('secrets backend', { timeout: 20_000 }, () => {
  let dir: string
  let storePath: string
  let env: Record<string, string | undefined>

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-secrets-'))
    storePath = join(dir, 'secrets.json')
    env = {
      MT_SECRETS_PATH: storePath,
      MT_SECRETS_PASSWORD: MASTER,
      MT_HOME: join(dir, 'home'),
      MT_PROJECT_ROOT: join(dir, 'proj'),
    }
    resetSecretStoreCache()
  })

  afterEach(async () => {
    resetSecretStoreCache()
    await rm(dir, { recursive: true, force: true })
  })

  it('creates a store and resolves a secret by name', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    const result = await setSecret(
      { name: 'OpenRouter-Key', secret: SECRET, username: 'boris', notes: 'main key' },
      { path: storePath },
      env,
    )

    expect(result.path).toBe(storePath)
    const secret = await getSecret('OpenRouter-Key', env)
    expect(secret.secret).toBe(SECRET)
    expect(secret.username).toBe('boris')
    expect(secret.notes).toBe('main key')
  })

  it('accepts secrets: and secrets:// prefixes in get and resolve', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    await setSecret({ name: 'Key', secret: SECRET }, { path: storePath }, env)

    expect((await getSecret('secrets:Key', env)).secret).toBe(SECRET)
    expect((await getSecret('secrets://Key', env)).secret).toBe(SECRET)
    expect(await resolveSecretValue('secrets://Key', env)).toBe(SECRET)
    expect(await resolveSecretValue('plain', env)).toBe('plain')
  })

  it('lists entry metadata without secrets, sorted by name', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    await setSecret({ name: 'b-key', secret: 'two', username: 'u2' }, { path: storePath }, env)
    await setSecret({ name: 'a-key', secret: 'one' }, { path: storePath }, env)

    const entries = await listSecretEntries(env)
    expect(entries.map((entry) => entry.name)).toEqual(['a-key', 'b-key'])
    expect(entries[0]).not.toHaveProperty('secret')
    expect(JSON.stringify(entries)).not.toContain('one')
  })

  it('refuses to create over an existing store', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    const err = await createSecretStore({ path: storePath, password: MASTER }).catch(
      (e: Error) => e,
    )
    expect((err as Error).message).toContain('already exists')
  })

  it('creates the store on first add and honors overwrite', async () => {
    await expect(getSecret('Key', env)).rejects.toThrow('Secrets store not found')

    await setSecret({ name: 'Key', secret: 'one' }, { path: storePath }, env)
    const dup = await setSecret({ name: 'Key', secret: 'two' }, { path: storePath }, env).catch(
      (e: Error) => e,
    )
    expect((dup as Error).message).toContain('already exists')
    expect((await getSecret('Key', env)).secret).toBe('one')

    await setSecret({ name: 'Key', secret: 'two' }, { path: storePath, overwrite: true }, env)
    expect((await getSecret('Key', env)).secret).toBe('two')
  })

  it('reports a wrong password without leaking it', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    await setSecret({ name: 'Key', secret: SECRET }, { path: storePath }, env)
    const err = await getSecret('Key', { ...env, MT_SECRETS_PASSWORD: 'wrong-password' }).catch(
      (e: Error) => e,
    )
    expect((err as Error).message).toContain('wrong master password')
    expect((err as Error).message).not.toContain('wrong-password')
    expect((err as Error).message).not.toContain(SECRET)
  })

  it('reads the master password from a file', async () => {
    const passwordFile = join(dir, 'master.txt')
    await writeFile(passwordFile, `${MASTER}\n`)
    await createSecretStore({ path: storePath, password: MASTER })
    await setSecret({ name: 'Key', secret: SECRET }, { path: storePath }, env)

    const secret = await getSecret('Key', {
      MT_SECRETS_PATH: storePath,
      MT_SECRETS_PASSWORD_FILE: passwordFile,
    })
    expect(secret.secret).toBe(SECRET)
  })

  it('rejects an empty explicit password', async () => {
    expect(secretsCredentialsConfigured(env)).toBe(true)
    expect(secretsCredentialsConfigured({})).toBe(false)
    expect(secretsCredentialsConfigured({ MT_SECRETS_PASSWORD: '' })).toBe(false)
    const emptyEnv = await getSecret('Key', {
      MT_SECRETS_PATH: storePath,
      MT_SECRETS_PASSWORD: '',
    }).catch((e: Error) => e)
    expect((emptyEnv as Error).message).toContain('non-empty')

    const empty = await createSecretStore({ path: storePath, password: '' }).catch((e: Error) => e)
    expect((empty as Error).message).toContain('non-empty')
  })

  it('detects tampering and malformed envelopes', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    await setSecret({ name: 'Key', secret: SECRET }, { path: storePath }, env)

    const raw = await readFile(storePath, 'utf-8')
    const envelope = JSON.parse(raw) as { ciphertext: string }
    const bytes = Buffer.from(envelope.ciphertext, 'base64')
    const first = bytes[0] ?? 0
    bytes[0] = first === 0 ? 1 : first ^ 0xff
    envelope.ciphertext = bytes.toString('base64')
    await writeFile(storePath, JSON.stringify(envelope))
    resetSecretStoreCache(storePath)

    const err = await getSecret('Key', env).catch((e: Error) => e)
    expect((err as Error).message).toContain('wrong master password')
    expect((err as Error).message).not.toContain(SECRET)

    await writeFile(storePath, JSON.stringify({ version: 2, kdf: 'scrypt' }))
    resetSecretStoreCache(storePath)
    const bad = await getSecret('Key', env).catch((e: Error) => e)
    expect((bad as Error).message).toContain('Invalid secrets store')
    // The v2 store written by the renamed backend is refused with a format hint, not a
    // decrypt error, so the operator learns to re-create it instead of hunting a password.
    expect((bad as Error).message).toContain('"version" must be 3')

    await writeFile(
      storePath,
      JSON.stringify({
        version: 3,
        kdf: 'scrypt',
        n: 32768,
        r: 8,
        p: 1,
        salt: '',
        iv: '',
        tag: '',
        ciphertext: '',
        secrets: {},
      }),
    )
    resetSecretStoreCache(storePath)
    const kdf = await getSecret('Key', env).catch((e: Error) => e)
    expect((kdf as Error).message).toContain('fixed KDF parameters')
  })

  it('recognizes refs and passes them through when disabled', async () => {
    expect(isStoreRef('secrets:Key')).toBe(true)
    expect(isStoreRef('keepass:Key')).toBe(false)
    await createSecretStore({ path: storePath, password: MASTER })
    await setSecret({ name: 'Key', secret: SECRET }, { path: storePath }, env)

    expect(await resolveSecretValue('secrets:Key', env)).toBe(SECRET)
    expect(await resolveSecretValue('secrets:Key', { ...env, MT_SECRETS: 'false' })).toBe(
      'secrets:Key',
    )
  })

  it('writes the store with mode 0600 and resolves vault refs without writing back', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    await setSecret({ name: 'OpenRouter-Key', secret: SECRET }, { path: storePath }, env)
    expect((await stat(storePath)).mode & 0o777).toBe(0o600)

    const project = join(dir, 'proj')
    const vaultPath = join(project, '.mt', 'vault.json')
    await saveVault(vaultPath, {
      version: 1,
      entries: { a: { provider: 'openrouter', apiKey: 'secrets:OpenRouter-Key' } },
    })

    const vault = await loadVault(project, env)
    expect(vault.entries.a?.apiKey).toBe(SECRET)

    const stored = await loadVault(project, env, { resolveRefs: false })
    expect(stored.entries.a?.apiKey).toBe('secrets:OpenRouter-Key')
    expect(await readFile(vaultPath, 'utf-8')).toContain('secrets:OpenRouter-Key')
    expect(await readFile(vaultPath, 'utf-8')).not.toContain(SECRET)
  })

  it('names the failing vault entry, not the secret', async () => {
    await createSecretStore({ path: storePath, password: MASTER })
    const project = join(dir, 'proj')
    await saveVault(join(project, '.mt', 'vault.json'), {
      version: 1,
      entries: { a: { provider: 'openrouter', apiKey: 'secrets:Missing' } },
    })
    const err = await loadVault(project, env).catch((e: Error) => e)
    expect((err as Error).message).toContain('Vault entry "a"')
    expect((err as Error).message).toContain('Secrets store entry "Missing" not found')
    expect((err as Error).message).not.toContain(SECRET)
  })

  it('defaults the path from MT_HOME', () => {
    expect(defaultSecretStorePath({ MT_HOME: '/h' })).toBe('/h/secrets.json')
    expect(defaultSecretStorePath({ HOME: '/x' })).toBe('/x/.mt/secrets.json')
    expect(defaultSecretStorePath({ MT_SECRETS_PATH: 'rel/f.json' })).toBe(resolve('rel/f.json'))
  })

  describe('default password', () => {
    const defEnv = (): Record<string, string> => ({
      MT_SECRETS_PATH: storePath,
      MT_HOME: join(dir, 'home'),
      MT_PROJECT_ROOT: join(dir, 'proj'),
    })

    beforeEach(() => {
      resetSecretDefaultWarning()
    })

    it('works with no password configured and warns exactly once', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await setSecret({ name: 'Key', secret: SECRET }, {}, defEnv())
        const got = await getSecret('Key', defEnv())
        expect(got.secret).toBe(SECRET)
        expect(await resolveSecretValue('secrets:Key', defEnv())).toBe(SECRET)
        expect(warn).toHaveBeenCalledTimes(1)
        const text = String(warn.mock.calls[0]?.[0])
        expect(text).toContain(DEFAULT_SECRET_WARNING)
        expect(text).toContain('MT_SECRETS_PASSWORD')
        expect(text).toContain('obfuscated')
        expect(text).not.toContain(SECRET)
        expect(text).not.toContain(DEFAULT_SECRET_PASSWORD)
      } finally {
        warn.mockRestore()
      }
    })

    it('does not warn when a password is configured', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await setSecret({ name: 'Key', secret: SECRET }, { path: storePath }, env)
        await getSecret('Key', env)
        expect(warn).not.toHaveBeenCalled()
      } finally {
        warn.mockRestore()
      }
    })

    it('a default-password store cannot be opened with another password', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        await setSecret({ name: 'Key', secret: SECRET }, {}, defEnv())
        await expect(getSecret('Key', env)).rejects.toThrow('wrong master password')
      } finally {
        warn.mockRestore()
      }
    })
  })
})
