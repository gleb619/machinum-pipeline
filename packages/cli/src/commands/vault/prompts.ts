import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { VAULT_PROVIDERS, isVaultProvider } from '@mt/core'
import type { VaultEntry, VaultProvider } from '@mt/core'
import { type VaultOptions, fail, splitList } from './args.js'

/** Plain prompt for a non-secret value; undefined when no TTY is attached. */
export async function askText(label: string): Promise<string | undefined> {
  if (!process.stdin.isTTY) return undefined
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = (await rl.question(`${label}: `)).trim()
    return answer === '' ? undefined : answer
  } finally {
    rl.close()
  }
}

/** Prompt with the keystrokes hidden — used for API keys. */
export function askSecret(label: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    const stdin = process.stdin
    if (!stdin.isTTY) {
      resolve(undefined)
      return
    }
    let value = ''
    const finish = (result: string | undefined): void => {
      stdin.off('data', onData)
      stdin.setRawMode(false)
      stdin.pause()
      process.stdout.write('\n')
      resolve(result)
    }
    const onData = (chunk: Buffer): void => {
      for (const char of chunk.toString('utf-8')) {
        if (char === '\n' || char === '\r' || char === '\u0004') {
          finish(value === '' ? undefined : value)
          return
        }
        if (char === '\u0003') {
          finish(undefined)
          return
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1)
          continue
        }
        value += char
      }
    }
    stdin.setRawMode(true)
    stdin.resume()
    stdin.on('data', onData)
    process.stdout.write(`${label}: `)
  })
}

/** Build the entry from flags, falling back to prompts when a TTY is attached. */
export async function buildEntry(options: VaultOptions): Promise<VaultEntry> {
  const providerRaw = options.provider ?? (await askText('Provider'))
  if (!providerRaw) {
    fail(`Missing --provider (one of: ${VAULT_PROVIDERS.join(', ')})`)
  }
  if (!isVaultProvider(providerRaw)) {
    fail(`Unknown provider "${providerRaw}" (expected one of: ${VAULT_PROVIDERS.join(', ')})`)
  }
  const provider: VaultProvider = providerRaw

  const baseUrl = options.baseUrl ?? (await askText('Base URL (optional)'))
  const apiKey = options.apiKey ?? (await askSecret('API key (optional)'))
  const models = options.models ?? splitList((await askText('Models (comma separated)')) ?? '')
  const defaultModel = options.defaultModel ?? (await askText('Default model (optional)'))
  const notes = options.notes ?? (await askText('Notes (optional)'))

  if (defaultModel && models && !models.includes(defaultModel)) {
    fail(`Default model "${defaultModel}" is not in the model list (${models.join(', ')})`)
  }

  const entry: VaultEntry = { provider }
  if (baseUrl) entry.baseUrl = baseUrl
  if (apiKey) entry.apiKey = apiKey
  if (options.apiKeys?.length) entry.apiKeys = options.apiKeys
  if (models) entry.models = models
  if (defaultModel) entry.defaultModel = defaultModel
  if (notes) entry.notes = notes
  return entry
}

/** Read a secret from a file, dropping one trailing newline. */
export async function readSecretFile(path: string, label: string): Promise<string> {
  try {
    return (await readFile(resolve(path), 'utf-8')).replace(/\r?\n$/, '')
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'unknown error'
    return fail(`Cannot read ${label} ${resolve(path)}: ${code}`)
  }
}

export async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  }
  return Buffer.concat(chunks)
    .toString('utf-8')
    .replace(/\r?\n$/, '')
}

export async function resolveNewPassword(
  options: VaultOptions,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  let password: string | undefined
  if (options.newPasswordFile) {
    password = await readSecretFile(options.newPasswordFile, 'new password file')
  } else if (env.MT_SECRETS_NEW_PASSWORD !== undefined) {
    password = env.MT_SECRETS_NEW_PASSWORD
  } else if (env.MT_SECRETS_NEW_PASSWORD_FILE) {
    password = await readSecretFile(
      env.MT_SECRETS_NEW_PASSWORD_FILE,
      'MT_SECRETS_NEW_PASSWORD_FILE',
    )
  } else if (process.stdin.isTTY) {
    const first = await askSecret('New master password')
    if (!first) fail('New master password must be non-empty')
    const second = await askSecret('Repeat new master password')
    if (first !== second) fail('Passwords do not match')
    password = first
  } else {
    fail(
      'Missing new master password: pass --new-password-file, set MT_SECRETS_NEW_PASSWORD(_FILE), or run on a TTY',
    )
  }
  if (!password) fail('New master password must be non-empty')
  return password
}

/** Value from a file, a hidden TTY prompt, or stdin (in that order); never an argument. */
export async function readSuppliedValue(
  file: string | undefined,
  label: string,
  prompt: string,
): Promise<string | undefined> {
  if (file) return readSecretFile(file, label)
  if (process.stdin.isTTY) return askSecret(prompt)
  return readStdin()
}
