import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetSecretDefaultWarning } from '@mt/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { vaultCommand } from '../../src/commands/vault.js'

const MASTER = 'cli-secrets-master-password'
const SECRET = 'sk-or-v1-CLISECRET1234'
const NEXT = 'sk-or-v1-CLINEXTSECRET5678'

function logged(): string[] {
  return vi.mocked(console.log).mock.calls.map((call) => String(call[0]))
}

describe('vault secrets subcommands', () => {
  let dir: string
  let storePath: string
  const saved: Record<string, string | undefined> = {}

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mt-vault-secrets-cli-'))
    storePath = join(dir, 'secrets.json')
    for (const key of [
      'MT_SECRETS_PATH',
      'MT_SECRETS_PASSWORD',
      'MT_SECRETS_PASSWORD_FILE',
      'MT_VAULT',
      'MT_HOME',
      'MT_PROJECT_ROOT',
    ]) {
      saved[key] = process.env[key]
    }
    process.env.MT_SECRETS_PATH = storePath
    process.env.MT_SECRETS_PASSWORD = MASTER
    process.env.MT_HOME = join(dir, 'home')
    process.env.MT_PROJECT_ROOT = dir
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null) => {
      throw new Error(`EXIT ${code}`)
    })
  })

  afterEach(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    vi.restoreAllMocks()
    await rm(dir, { recursive: true, force: true })
  })

  it('secrets-init creates a 0600 store and refuses to overwrite it', async () => {
    await vaultCommand(['secrets-init'])
    expect(logged().join('\n')).toContain(storePath)
    expect((await stat(storePath)).mode & 0o777).toBe(0o600)

    await expect(vaultCommand(['secrets-init'])).rejects.toThrow('EXIT 1')
    expect(vi.mocked(console.error).mock.calls.flat().join('\n')).toContain('already exists')
  })

  it('secrets-add stores a secret and secrets-list shows it without the value', async () => {
    await vaultCommand(['secrets-init'])
    await vaultCommand(['secrets-add', 'OpenRouter-Key', '--secret', SECRET, '--username', 'boris'])

    const output = logged().join('\n')
    expect(output).toContain('Saved secret "OpenRouter-Key"')
    expect(output).not.toContain(SECRET)

    vi.mocked(console.log).mockClear()
    await vaultCommand(['secrets-list'])
    const list = logged().join('\n')
    expect(list).toContain('OpenRouter-Key')
    expect(list).toContain('boris')
    expect(list).not.toContain(SECRET)
  })

  it('secrets-add --force overwrites an existing entry', async () => {
    await vaultCommand(['secrets-init'])
    await vaultCommand(['secrets-add', 'Key', '--secret', 'one'])
    await expect(vaultCommand(['secrets-add', 'Key', '--secret', 'two'])).rejects.toThrow('EXIT 1')
    await vaultCommand(['secrets-add', 'Key', '--secret', 'two', '--force'])

    vi.mocked(console.log).mockClear()
    await vaultCommand(['secrets-status'])
    expect(logged().join('\n')).toContain('unlocked: 1 entry')
  })

  it('secrets-status reports path, credentials and unlock state', async () => {
    await vaultCommand(['secrets-init'])
    await vaultCommand(['secrets-add', 'Key', '--secret', SECRET])

    vi.mocked(console.log).mockClear()
    await vaultCommand(['secrets-status'])
    const output = logged().join('\n')
    expect(output).toContain(`store: ${storePath}`)
    expect(output).toContain('state: exists')
    expect(output).toContain('credentials: configured')
    expect(output).toContain('unlocked: 1 entry')
    expect(output).not.toContain(SECRET)
  })

  it('secrets-status reports a missing store without failing', async () => {
    process.env.MT_SECRETS_PATH = join(dir, 'missing.secrets.json')
    await vaultCommand(['secrets-status'])
    expect(logged().join('\n')).toContain('state: missing')
  })

  it('without credentials the built-in default password is used, with a one-time warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    resetSecretDefaultWarning()
    Reflect.deleteProperty(process.env, 'MT_SECRETS_PASSWORD')
    Reflect.deleteProperty(process.env, 'MT_SECRETS_PASSWORD_FILE')
    await vaultCommand(['secrets-add', 'Key', '--secret', SECRET])
    await vaultCommand(['secrets-add', 'Key2', '--secret', SECRET])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('MT_SECRETS_PASSWORD')
    expect(warn.mock.calls.flat().join('\n')).not.toContain(SECRET)

    vi.mocked(console.log).mockClear()
    await vaultCommand(['secrets-status'])
    expect(logged().join('\n')).toContain('built-in default')
    expect(logged().join('\n')).toContain('unlocked: 2 entries')
  })

  it('a store made with another password is not readable with the default', async () => {
    await vaultCommand(['secrets-add', 'Key', '--secret', SECRET])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    Reflect.deleteProperty(process.env, 'MT_SECRETS_PASSWORD')
    await expect(vaultCommand(['secrets-add', 'Key2', '--secret', SECRET])).rejects.toThrow(
      'EXIT 1',
    )
    expect(vi.mocked(console.error).mock.calls.flat().join('\n')).toContain('wrong master password')
  })

  it('vault add can store a secrets ref and keeps it on disk', async () => {
    const vaultPath = join(dir, 'vault.json')
    process.env.MT_VAULT = vaultPath
    await vaultCommand([
      'add',
      'or',
      '--provider',
      'openrouter',
      '--api-key',
      'secrets:OpenRouter-Key',
      '--force',
    ])
    const stored = JSON.parse(await readFile(vaultPath, 'utf-8'))
    expect(stored.entries.or.apiKey).toBe('secrets:OpenRouter-Key')
  })
  it('secrets-rekey (file) then secrets-rotate (value file) keep refs and never print values', async () => {
    const pwFile = join(dir, 'new.pw')
    const valFile = join(dir, 'value.txt')
    await writeFile(pwFile, 'brand-new-master\n', { mode: 0o600 })
    await writeFile(valFile, `${NEXT}\n`, { mode: 0o600 })
    await vaultCommand(['secrets-add', 'Key', '--secret', SECRET])
    await vaultCommand(['secrets-rekey', '--new-password-file', pwFile])
    expect((await stat(storePath)).mode & 0o777).toBe(0o600)

    await expect(vaultCommand(['secrets-list'])).rejects.toThrow('EXIT 1')
    process.env.MT_SECRETS_PASSWORD = 'brand-new-master'
    await vaultCommand(['secrets-rotate', 'Key', '--value-file', valFile])
    vi.mocked(console.log).mockClear()
    await vaultCommand(['secrets-list'])
    const out = logged().join('\n')
    expect(out).toContain('Key')
    expect(out).toContain('rotated')
    const all = [...logged(), ...vi.mocked(console.error).mock.calls.flat().map(String)].join('\n')
    for (const leaked of [SECRET, NEXT, 'brand-new-master']) expect(all).not.toContain(leaked)
  })

  it('secrets-rekey with the same password and secrets-rotate of a missing name fail', async () => {
    const pwFile = join(dir, 'same.pw')
    await writeFile(pwFile, MASTER)
    await vaultCommand(['secrets-add', 'Key', '--secret', SECRET])
    await expect(vaultCommand(['secrets-rekey', '--new-password-file', pwFile])).rejects.toThrow(
      'EXIT 1',
    )
    const valFile = join(dir, 'v.txt')
    await writeFile(valFile, NEXT)
    await expect(vaultCommand(['secrets-rotate', 'Nope', '--value-file', valFile])).rejects.toThrow(
      'EXIT 1',
    )
    const errs = vi.mocked(console.error).mock.calls.flat().join('\n')
    expect(errs).toContain('identical')
    expect(errs).toContain('mt vault secrets-add')
    expect(errs).not.toContain(NEXT)
  })

  it('secrets-rotate rejects the value as a CLI argument', async () => {
    await vaultCommand(['secrets-add', 'Key', '--secret', SECRET])
    await expect(vaultCommand(['secrets-rotate', 'Key', '--secret', NEXT])).rejects.toThrow(
      'EXIT 1',
    )
  })
  it('secrets-keyring manages encryption keys; secrets under different kids resolve', async () => {
    const keyFile = join(dir, 'enc.key')
    await writeFile(keyFile, `${'cd'.repeat(32)}\n`, { mode: 0o600 })
    await vaultCommand(['secrets-add', 'One', '--secret', SECRET])
    await vaultCommand(['secrets-keyring', 'add', '--kid', 'ops', '--enc-key-file', keyFile])
    await vaultCommand(['secrets-add', 'Two', '--secret', NEXT])
    await vaultCommand(['secrets-add', 'Three', '--secret', 'three', '--kid', 'k1'])
    await expect(vaultCommand(['secrets-keyring', 'rm', 'k1'])).rejects.toThrow('EXIT 1')
    expect(vi.mocked(console.error).mock.calls.flat().join('\n')).toContain('still seals 2')

    vi.mocked(console.log).mockClear()
    await vaultCommand(['secrets-keyring', 'rotate', '--reencrypt'])
    await vaultCommand(['secrets-keyring', 'list'])
    await vaultCommand(['secrets-list'])
    await vaultCommand(['secrets-status'])
    await vaultCommand(['secrets-keyring', 'rm', 'k1'])
    const out = logged().join('\n')
    expect(out).toContain('re-encrypted 3 secrets')
    expect(out).toContain('active: k2')
    for (const leaked of [SECRET, NEXT, 'cd'.repeat(32)]) expect(out).not.toContain(leaked)
  })
})
