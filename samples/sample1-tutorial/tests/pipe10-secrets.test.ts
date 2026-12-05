import { execFileSync } from 'node:child_process'
import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { BASE_ENV, CHAPTERS, MT_BIN, SAMPLE_DIR, clean, run } from './helpers.js'

const RESULT = join(CHAPTERS, 'secrets-demo.jsonl')
const STORE = join(tmpdir(), `mt-sample1-secrets-${process.pid}.json`)
const SECRET_REF = /^(secrets|keepass|vlt):.+/

let hasFailure = false

async function cleanup(): Promise<void> {
  await clean(RESULT, STORE, join(SAMPLE_DIR, '.mt'))
}

function runDemo(): string {
  // The caller's password/backend config applies to both the add and the run, so they agree;
  // only the store location is private.
  const env = { ...BASE_ENV, MT_SECRETS_PATH: STORE, MT_KEEPASS: 'false', MT_VLT: 'false' }
  execFileSync(
    process.execPath,
    [MT_BIN, 'vault', 'secrets-add', 'demo-secrets', '--secret', 'sk-demo-FAKE-SECRET-0000'],
    { cwd: SAMPLE_DIR, env, stdio: 'pipe', timeout: 60_000 },
  )
  return run('pipe10-secrets.ts', {
    env: {
      MT_SECRETS_PATH: STORE,
      MT_KEEPASS: 'false',
      MT_VLT: 'false',
      MT_VAULT: './vault.secrets.json',
      MT_DEMO_VAULT_REF: 'vault://demo-secrets',
    },
  })
}

async function resultItem(): Promise<{ entry: string; provider: string; keyLength: number }> {
  const raw = await readFile(RESULT, 'utf-8')
  const line = JSON.parse(raw.trim().split('\n')[0] ?? '{}') as {
    variables: Array<{ name: string; qualifier: string; value: unknown }>
  }
  const item = line.variables.find(
    (variable) => variable.name === 'item' && variable.qualifier === 'new',
  )
  return item?.value as { entry: string; provider: string; keyLength: number }
}

beforeAll(cleanup)

afterEach(({ task }) => {
  if (task.result?.state === 'fail') hasFailure = true
})

afterAll(async () => {
  if (!hasFailure) await cleanup()
})

describe('pipe10 secrets demo (secrets backend, offline)', () => {
  it('keeps only refs in the vault file', async () => {
    const files = (await readdir(SAMPLE_DIR)).filter((file) => /^vault\..+\.json$/.test(file))
    expect(files.length).toBeGreaterThanOrEqual(1)
    for (const file of files) {
      const vault = JSON.parse(await readFile(join(SAMPLE_DIR, file), 'utf-8')) as {
        entries: Record<string, { apiKey?: string; apiKeys?: string[] }>
      }
      for (const entry of Object.values(vault.entries)) {
        for (const key of [entry.apiKey, ...(entry.apiKeys ?? [])]) {
          if (key !== undefined) expect(key, file).toMatch(SECRET_REF)
        }
      }
    }
  })

  it('resolves the secrets ref and reports only the key length', async () => {
    const output = runDemo()
    expect(output).toContain('secrets-demo')
    expect(output).toContain('"entry":"demo-secrets"')
    expect(output).toContain('"provider":"openrouter"')
    expect(output).toContain('"keyLength":24')
    expect(output).not.toContain('sk-demo-FAKE')
    expect(await resultItem()).toEqual({
      entry: 'demo-secrets',
      provider: 'openrouter',
      keyLength: 24,
    })
    expect(await readFile(RESULT, 'utf-8')).not.toContain('sk-demo-FAKE')
  })
})
