import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_SECRET_WARNING, setSecret } from '@mt/core'
import { resetVltCache } from '@mt/plugins'
import { afterEach, describe, expect, it } from 'vitest'
import { type BackendHandle, startBackend } from '../../server/standalone.js'

interface TestProject {
  root: string
  handle: BackendHandle
}

interface BackendBody {
  prefix: string
  label: string
  enabled: boolean
  present: boolean
  location: string
  warning: string | null
  keys: Array<{
    name: string
    present: boolean | null
    references: Array<{ file: string; path: string }>
  }>
}

interface InventoryBody {
  schemaVersion: number
  backends: BackendBody[]
  plaintext: Array<{ file: string; path: string }>
  warnings: string[]
}

const cleanups: Array<() => Promise<void>> = []
const savedEnv: Record<string, string | undefined> = {}

function setEnv(key: string, value: string | undefined): void {
  if (!(key in savedEnv)) savedEnv[key] = process.env[key]
  if (value === undefined) Reflect.deleteProperty(process.env, key)
  else process.env[key] = value
}

afterEach(async () => {
  resetVltCache()
  for (const cleanup of cleanups.splice(0)) await cleanup()
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) Reflect.deleteProperty(process.env, key)
    else process.env[key] = value
  }
  for (const key of Object.keys(savedEnv)) delete savedEnv[key]
})

const MT_JSON = JSON.stringify({
  project: { name: 'vault-demo' },
  serve: { tokenRef: 'secrets:serve-token' },
  remote: { tokenRef: 'vlt:vlt-token' },
})

const VAULT_JSON = JSON.stringify({
  version: 1,
  entries: {
    openrouter: { provider: 'openrouter', apiKey: 'secrets:alpha' },
    pool: {
      provider: 'openrouter',
      apiKeys: ['secrets:missing', 'keepass:Missing Entry'],
    },
  },
})

async function startProject(
  options: {
    secrets?: boolean
    vault?: string
    createStore?: boolean
    masterKey?: string
    /** `null` removes every env password/file and isolates the user key path. */
    masterPassword?: string | null
    token?: string
    /** Writes a fake `vlt` binary into `<root>/bin` and puts it first on PATH. */
    vlt?: (binDir: string) => Promise<void>
  } = {},
): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-secrets-'))
  await mkdir(join(root, '.mt'), { recursive: true })
  await writeFile(join(root, 'mt.json'), MT_JSON)
  await writeFile(join(root, '.mt', 'vault.json'), options.vault ?? VAULT_JSON)

  setEnv('MT_VAULT', join(root, '.mt', 'vault.json'))
  setEnv('MT_SECRETS_PATH', join(root, '.mt', 'secrets.json'))
  setEnv('MT_KEEPASS_PATH', join(root, '.mt', 'secrets.kdbx'))
  setEnv('MT_SECRETS', options.secrets === false ? 'false' : undefined)

  if (options.vlt === undefined) {
    setEnv('MT_VLT', 'false')
  } else {
    const binDir = join(root, 'bin')
    await options.vlt(binDir)
    setEnv('MT_VLT', undefined)
    setEnv('PATH', `${binDir}:${process.env.PATH ?? ''}`)
    resetVltCache()
  }

  if (options.masterKey !== undefined) {
    await writeFile(join(root, '.mt', 'master.key'), `${options.masterKey}\n`, { mode: 0o600 })
    const mtHome = join(root, '.home')
    await mkdir(mtHome, { recursive: true })
    setEnv('MT_SECRETS_PASSWORD', undefined)
    setEnv('MT_HOME', mtHome)
    setEnv('MT_PROJECT_ROOT', undefined)
  } else if (options.masterPassword === null) {
    const mtHome = join(root, '.home')
    await mkdir(mtHome, { recursive: true })
    setEnv('MT_SECRETS_PASSWORD', undefined)
    setEnv('MT_SECRETS_PASSWORD_FILE', undefined)
    setEnv('MT_HOME', mtHome)
    setEnv('MT_PROJECT_ROOT', undefined)
  } else {
    setEnv('MT_SECRETS_PASSWORD', options.masterPassword ?? 'test-master-password')
  }

  const storeEnv = { ...process.env, MT_PROJECT_ROOT: root }
  if (options.createStore !== false) {
    await setSecret(
      { name: 'alpha', secret: 'super-secret-value' },
      { path: join(root, '.mt', 'secrets.json') },
      storeEnv,
    )
    await setSecret(
      { name: 'serve-token', secret: 'test-serve-token' },
      { path: join(root, '.mt', 'secrets.json') },
      storeEnv,
    )
  }

  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
    ...(options.token !== undefined && { token: options.token }),
  })
  cleanups.push(async () => {
    await handle.close()
    await rm(root, { recursive: true, force: true })
  })
  return { root, handle }
}

async function inventory(
  handle: BackendHandle,
  token = 'test-serve-token',
): Promise<InventoryBody> {
  const response = await fetch(`${handle.url}/api/secrets`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(response.status).toBe(200)
  return (await response.json()) as InventoryBody
}

function backend(body: InventoryBody, prefix: string): BackendBody {
  const found = body.backends.find((candidate) => candidate.prefix === prefix)
  if (!found) throw new Error(`missing backend '${prefix}' in ${JSON.stringify(body.backends)}`)
  return found
}

describe('GET /api/secrets', () => {
  it('lists backends, key names, presence and config paths without values', async () => {
    const { handle } = await startProject()
    const body = await inventory(handle)

    expect(body.schemaVersion).toBe(1)
    expect(body.backends.map((entry) => entry.prefix)).toEqual(['secrets:', 'vlt:', 'keepass:'])
    expect(JSON.stringify(body)).not.toContain('super-secret-value')
    expect(JSON.stringify(body)).not.toContain('test-serve-token')
    expect(body.plaintext).toEqual([])
    expect(body.warnings).not.toContain(DEFAULT_SECRET_WARNING)

    const secrets = backend(body, 'secrets:')
    expect(secrets.enabled).toBe(true)
    expect(secrets.present).toBe(true)
    expect(secrets.location).toBe('.mt/secrets.json')
    expect(secrets.keys).toEqual([
      {
        name: 'alpha',
        present: true,
        references: [{ file: '.mt/vault.json', path: 'entries.openrouter.apiKey' }],
      },
      {
        name: 'missing',
        present: false,
        references: [{ file: '.mt/vault.json', path: 'entries.pool.apiKeys[0]' }],
      },
      {
        name: 'serve-token',
        present: true,
        references: [{ file: 'mt.json', path: 'serve.tokenRef' }],
      },
    ])

    const vlt = backend(body, 'vlt:')
    expect(vlt.enabled).toBe(false)
    expect(vlt.warning).toContain('MT_VLT=false')
    expect(vlt.keys).toEqual([
      {
        name: 'vlt-token',
        present: null,
        references: [{ file: 'mt.json', path: 'remote.tokenRef' }],
      },
    ])

    const keepass = backend(body, 'keepass:')
    expect(keepass.present).toBe(false)
    expect(keepass.warning).toContain('No KeePass database')
    expect(keepass.keys).toEqual([
      {
        name: 'Missing Entry',
        present: false,
        references: [{ file: '.mt/vault.json', path: 'entries.pool.apiKeys[1]' }],
      },
    ])
  })

  it('marks the secrets backend disabled by env and keeps key names visible', async () => {
    const { handle } = await startProject({ secrets: false })
    const body = await inventory(handle, 'secrets:serve-token')
    const secrets = backend(body, 'secrets:')

    expect(secrets.enabled).toBe(false)
    expect(secrets.warning).toContain('Disabled by MT_SECRETS=false')
    expect(secrets.keys.map((key) => key.name)).toContain('alpha')
    expect(secrets.keys.every((key) => key.present === null)).toBe(true)
  })

  it('resolves the master key from the served root when the process cwd differs', async () => {
    const { handle } = await startProject({
      masterKey: 'project-local-master-key',
      token: 'test-serve-token',
    })

    const elsewhere = await mkdtemp(join(tmpdir(), 'mt-webui-elsewhere-'))
    const previousCwd = process.cwd()
    process.chdir(elsewhere)
    try {
      const body = await inventory(handle)
      const secrets = backend(body, 'secrets:')

      expect(secrets.present).toBe(true)
      expect(secrets.warning).toBeNull()
      expect(secrets.location).toBe('.mt/secrets.json')
      expect(secrets.keys).toEqual([
        {
          name: 'alpha',
          present: true,
          references: [{ file: '.mt/vault.json', path: 'entries.openrouter.apiKey' }],
        },
        {
          name: 'missing',
          present: false,
          references: [{ file: '.mt/vault.json', path: 'entries.pool.apiKeys[0]' }],
        },
        {
          name: 'serve-token',
          present: true,
          references: [{ file: 'mt.json', path: 'serve.tokenRef' }],
        },
      ])
    } finally {
      process.chdir(previousCwd)
      await rm(elsewhere, { recursive: true, force: true })
    }
  })

  it('reports false, never null, for references when the backing file is absent', async () => {
    const { handle } = await startProject({ createStore: false, token: 'test-serve-token' })
    const body = await inventory(handle)

    const fileBacked = body.backends.filter((entry) => entry.prefix !== 'vlt:')
    for (const entry of fileBacked) expect(entry.present).toBe(false)

    const keys = fileBacked.flatMap((entry) => entry.keys)
    expect(keys.length).toBeGreaterThan(0)
    for (const key of keys) {
      expect(key.references.length).toBeGreaterThan(0)
      expect(key.present).toBe(false)
    }
  })

  it('reports a malformed vault file as a warning instead of failing', async () => {
    const { handle } = await startProject({ vault: '{ not json' })
    const body = await inventory(handle)

    expect(body.warnings.some((warning) => warning.includes('Skipping vault'))).toBe(true)
    expect(backend(body, 'secrets:').keys.map((key) => key.name)).toContain('serve-token')
  })

  it('names plaintext vault fields by file and path', async () => {
    const { handle } = await startProject({
      vault: JSON.stringify({
        version: 1,
        entries: {
          local: { provider: 'openrouter', apiKey: 'sk-plaintext-primary' },
          pool: {
            provider: 'openrouter',
            apiKeys: ['secrets:alpha', 'keepass:Some Entry', 'sk-plaintext-second'],
          },
        },
      }),
    })
    const body = await inventory(handle)

    expect(body.plaintext).toEqual([
      { file: '.mt/vault.json', path: 'entries.local.apiKey' },
      { file: '.mt/vault.json', path: 'entries.pool.apiKeys[2]' },
    ])
    expect(JSON.stringify(body)).not.toContain('sk-plaintext')
  })

  it('never serializes a plaintext vault value', async () => {
    const values = [
      'sk-live-abcdef',
      'plain value with spaces',
      '{"nested":"json"}',
      'not-a-ref-secret',
    ]
    const vault = JSON.stringify({
      version: 1,
      entries: Object.fromEntries(
        values.map((value, index) => [
          `entry${index}`,
          index % 2 === 0
            ? { provider: 'openrouter', apiKey: value }
            : { provider: 'openrouter', apiKeys: ['secrets:alpha', value] },
        ]),
      ),
    })
    const { handle } = await startProject({ vault })
    const body = await inventory(handle)
    const serialized = JSON.stringify(body)

    for (const value of values) expect(serialized).not.toContain(value)
    expect(body.plaintext).toHaveLength(values.length)
    expect(body.plaintext).toContainEqual({
      file: '.mt/vault.json',
      path: 'entries.entry0.apiKey',
    })
    expect(body.plaintext).toContainEqual({
      file: '.mt/vault.json',
      path: 'entries.entry1.apiKeys[1]',
    })
  })

  it('warns when no password or master key protects the store', async () => {
    const { handle } = await startProject({ masterPassword: null, token: 'test-serve-token' })
    const body = await inventory(handle)

    expect(body.warnings).toContain(DEFAULT_SECRET_WARNING)
  })
})

describe('GET /api/secrets vlt find diagnostics', () => {
  async function writeVlt(binDir: string, script: string): Promise<void> {
    await mkdir(binDir, { recursive: true })
    await writeFile(join(binDir, 'vlt'), script, { mode: 0o755 })
  }

  it('warns that vlt find timed out', async () => {
    const { handle } = await startProject({
      vlt: (binDir) => writeVlt(binDir, '#!/bin/sh\nexec sleep 30\n'),
    })
    const vlt = backend(await inventory(handle), 'vlt:')

    expect(vlt.warning).toContain('timed out')
  })

  it('warns when the vlt binary is missing its interpreter', async () => {
    const { handle } = await startProject({
      vlt: (binDir) => writeVlt(binDir, `#!${join(binDir, 'missing')}\n`),
    })
    const vlt = backend(await inventory(handle), 'vlt:')

    expect(vlt.warning).toContain('Cannot execute bin/vlt (ENOENT)')
  })

  it('warns when the vlt binary cannot be executed', async () => {
    const { handle } = await startProject({
      vlt: async (binDir) => {
        await mkdir(binDir, { recursive: true })
        await writeFile(join(binDir, 'interpreter'), 'not executable', { mode: 0o644 })
        await writeVlt(binDir, `#!${join(binDir, 'interpreter')}\n`)
      },
    })
    const vlt = backend(await inventory(handle), 'vlt:')

    expect(vlt.warning).toContain('Cannot execute bin/vlt (EACCES)')
  })

  it('warns with the exit code and stderr summary for any other failure', async () => {
    const { handle } = await startProject({
      vlt: (binDir) =>
        writeVlt(binDir, '#!/bin/sh\nprintf "vault is unreachable\\n" >&2\nexit 3\n'),
    })
    const vlt = backend(await inventory(handle), 'vlt:')

    expect(vlt.warning).toContain('vlt find failed (exit code 3)')
    expect(vlt.warning).toContain('vault is unreachable')
  })

  it('warns that the vlt session is locked or expired', async () => {
    const { handle } = await startProject({
      vlt: (binDir) =>
        writeVlt(binDir, '#!/bin/sh\nprintf "session locked or expired\\n" >&2\nexit 1\n'),
    })
    const vlt = backend(await inventory(handle), 'vlt:')

    expect(vlt.warning).toContain('vlt session locked or expired')
    expect(vlt.warning).toContain('vlt login')
  })
})
