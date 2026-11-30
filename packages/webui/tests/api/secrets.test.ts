import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setSecret } from '@mt/core'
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
  options: { secrets?: boolean; vault?: string } = {},
): Promise<TestProject> {
  const root = await mkdtemp(join(tmpdir(), 'mt-webui-secrets-'))
  await mkdir(join(root, '.mt'), { recursive: true })
  await writeFile(join(root, 'mt.json'), MT_JSON)
  await writeFile(join(root, '.mt', 'vault.json'), options.vault ?? VAULT_JSON)

  setEnv('MT_VAULT', join(root, '.mt', 'vault.json'))
  setEnv('MT_SECRETS_PATH', join(root, '.mt', 'secrets.json'))
  setEnv('MT_SECRETS_PASSWORD', 'test-master-password')
  setEnv('MT_KEEPASS_PATH', join(root, '.mt', 'secrets.kdbx'))
  setEnv('MT_VLT', 'false')
  setEnv('MT_SECRETS', options.secrets === false ? 'false' : undefined)

  await setSecret(
    { name: 'alpha', secret: 'super-secret-value' },
    { path: join(root, '.mt', 'secrets.json') },
    process.env,
  )
  await setSecret(
    { name: 'serve-token', secret: 'test-serve-token' },
    { path: join(root, '.mt', 'secrets.json') },
    process.env,
  )

  const handle = await startBackend({
    port: 0,
    host: '127.0.0.1',
    router: false,
    projectRoot: root,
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
        present: null,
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

  it('reports a malformed vault file as a warning instead of failing', async () => {
    const { handle } = await startProject({ vault: '{ not json' })
    const body = await inventory(handle)

    expect(body.warnings.some((warning) => warning.includes('Skipping vault'))).toBe(true)
    expect(backend(body, 'secrets:').keys.map((key) => key.name)).toContain('serve-token')
  })
})
