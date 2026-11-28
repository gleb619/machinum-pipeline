import { createDecipheriv, createHash, scryptSync } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * Router-local encrypted secrets store backend. Deliberate sync duplicate of
 * `packages/core/src/secrets.ts` (the router is standalone and must not import `@mt/*`;
 * keep both in sync). Everything is synchronous: `readFileSync`/`statSync` plus
 * `scryptSync`/`createDecipheriv` from `node:crypto`.
 *
 * Vault `apiKey` / `apiKeys[]` values of the form `secrets:<name>` are resolved in
 * memory against the encrypted JSON store. Errors name the path and entry only.
 */

export const SECRET_REF_PREFIX = 'secrets:'

/** Built-in fallback password; keep in sync with `DEFAULT_SECRET_PASSWORD` in `@mt/core`. */
export const DEFAULT_SECRET_PASSWORD = 'mt-secrets-default-password-NOT-SECRET'

export const DEFAULT_SECRET_WARNING =
  'mt: secrets store uses the built-in default password: secrets are only obfuscated, not protected. Run `mt vault master-key generate --rekey` to create a private master key and re-encrypt the store with it (or set MT_SECRETS_PASSWORD / MT_SECRETS_PASSWORD_FILE; `mt vault secrets-rekey` changes the password explicitly).'

let defaultWarned = false
const warnedKeyFiles = new Set<string>()

function warnDefaultPassword(): void {
  if (defaultWarned) return
  defaultWarned = true
  console.warn(DEFAULT_SECRET_WARNING)
}

const KEYRING_AAD = Buffer.from('mt-secrets-v3-keyring', 'ascii')
const SECRET_AAD_PREFIX = 'mt-secrets-v3-secret'
const SECRET_KDF_N = 16384
const SECRET_KDF_R = 8
const SECRET_KDF_P = 1
const SECRET_MAXMEM = 64 * 1024 * 1024
/** Keep in sync with `STORE_VERSION` in `packages/core/src/secrets/crypto.ts`. */
const STORE_VERSION = 3

type Env = Record<string, string | undefined>

/** Default store path: `$MT_SECRETS_PATH`, else `$MT_HOME|~/.mt/secrets.json`. */
export function defaultSecretStorePath(env: Env = process.env): string {
  const explicit = env.MT_SECRETS_PATH
  if (explicit) return resolve(explicit)
  return join(env.MT_HOME || join(env.HOME || homedir(), '.mt'), 'secrets.json')
}

export function isStoreRef(value: string): boolean {
  return value.startsWith(SECRET_REF_PREFIX)
}

export function secretsDisabled(env: Env = process.env): boolean {
  return env.MT_SECRETS === 'false'
}

/**
 * Master-password resolution order (identical to `@mt/core`): `MT_SECRETS_PASSWORD` >
 * `MT_SECRETS_PASSWORD_FILE` > project `<MT_PROJECT_ROOT|cwd>/.mt/master.key` > user
 * `$MT_HOME|~/.mt/master.key` > built-in default.
 */
export function masterKeyPaths(env: Env = process.env): { project: string; user: string } {
  const root = resolve(env.MT_PROJECT_ROOT || process.cwd())
  return {
    project: join(root, '.mt', 'master.key'),
    user: join(env.MT_HOME || join(env.HOME || homedir(), '.mt'), 'master.key'),
  }
}

function readKeyFile(path: string): string | undefined {
  let raw: string
  try {
    raw = readFileSync(path, 'utf-8')
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
    throw new Error(`Cannot read master key file ${path}: ${code ?? 'unknown error'}`)
  }
  if (process.platform !== 'win32' && !warnedKeyFiles.has(path)) {
    try {
      if ((statSync(path).mode & 0o077) !== 0) {
        warnedKeyFiles.add(path)
        console.warn(
          `mt: master key file ${path} is readable by other users: run \`chmod 600 ${path}\``,
        )
      }
    } catch {
      // stat race: ignore
    }
  }
  const key = raw.trim()
  if (key === '') throw new Error(`Master key file ${path} is empty: regenerate it`)
  return key
}

function masterPassword(env: Env): string | undefined {
  if (env.MT_SECRETS_PASSWORD !== undefined) return env.MT_SECRETS_PASSWORD
  const file = env.MT_SECRETS_PASSWORD_FILE
  if (file) {
    try {
      return readFileSync(resolve(file), 'utf-8').replace(/\r?\n$/, '')
    } catch (err) {
      const code = (err as { code?: string }).code ?? 'unknown error'
      throw new Error(`Cannot read MT_SECRETS_PASSWORD_FILE ${resolve(file)}: ${code}`)
    }
  }
  const paths = masterKeyPaths(env)
  return readKeyFile(paths.project) ?? readKeyFile(paths.user)
}

function requirePassword(env: Env): string {
  const password = masterPassword(env)
  if (password === undefined) {
    warnDefaultPassword()
    return DEFAULT_SECRET_PASSWORD
  }
  if (password === '') {
    throw new Error(
      'Secrets store master password must be non-empty: fix MT_SECRETS_PASSWORD (or MT_SECRETS_PASSWORD_FILE), or unset both to use a master key file or the built-in default',
    )
  }
  return password
}

interface StoredSecret {
  kid: string
  iv: string
  tag: string
  ciphertext: string
}

interface SecretEnvelope {
  version: number
  kdf: string
  n: number
  r: number
  p: number
  salt: string
  iv: string
  tag: string
  ciphertext: string
  secrets: Record<string, StoredSecret>
}

/** Unlocked store: encryption keys (kid -> 32-byte key) plus the sealed secrets. */
interface SecretStore {
  keys: Record<string, Buffer>
  secrets: Record<string, StoredSecret>
}

function openFailure(path: string): Error {
  return new Error(
    `Cannot open secrets store ${path}: wrong master password, or a corrupted/tampered file`,
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function gcmOpen(key: Buffer, part: StoredSecret | SecretEnvelope, aad: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(part.iv, 'base64'))
  decipher.setAAD(aad)
  decipher.setAuthTag(Buffer.from(part.tag, 'base64'))
  return Buffer.concat([
    decipher.update(Buffer.from(part.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf-8')
}

function decryptStore(envelope: SecretEnvelope, password: string, path: string): SecretStore {
  if (!isRecord(envelope.secrets)) throw openFailure(path)
  for (const stored of Object.values(envelope.secrets)) {
    if (
      !isRecord(stored) ||
      typeof stored.kid !== 'string' ||
      typeof stored.iv !== 'string' ||
      typeof stored.tag !== 'string' ||
      typeof stored.ciphertext !== 'string'
    ) {
      throw openFailure(path)
    }
  }
  try {
    const key = scryptSync(password, Buffer.from(envelope.salt, 'base64'), 32, {
      N: SECRET_KDF_N,
      r: SECRET_KDF_R,
      p: SECRET_KDF_P,
      maxmem: SECRET_MAXMEM,
    })
    const data: unknown = JSON.parse(gcmOpen(key, envelope, KEYRING_AAD))
    if (!isRecord(data) || !isRecord(data.keys)) throw openFailure(path)
    const keys: Record<string, Buffer> = {}
    for (const [kid, record] of Object.entries(data.keys)) {
      if (!isRecord(record) || typeof record.key !== 'string') throw openFailure(path)
      keys[kid] = Buffer.from(record.key, 'base64')
    }
    return { keys, secrets: envelope.secrets }
  } catch {
    throw openFailure(path)
  }
}

interface CacheEntry {
  signature: string
  store: SecretStore
}

const storeCache = new Map<string, CacheEntry>()

export function resetSecretStoreState(): void {
  storeCache.clear()
  defaultWarned = false
  warnedKeyFiles.clear()
}

/** Cheap change detector: store mtime + size. Never reads content. */
export function secretsSignature(env: Env = process.env): string {
  if (secretsDisabled(env)) return 'disabled'
  const path = defaultSecretStorePath(env)
  try {
    const info = statSync(path)
    return `${info.mtimeMs}:${info.size}`
  } catch {
    return 'missing'
  }
}

function openStore(path: string, password: string): SecretStore {
  const fingerprint = createHash('sha256').update(password).digest('hex')
  let signature: string
  try {
    const info = statSync(path)
    signature = `${info.mtimeMs}:${info.size}:${fingerprint}`
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'ENOENT') {
      throw new Error(
        `Secrets store not found at ${path}. Set MT_SECRETS_PATH or add a secret with \`mt vault secrets-add <name>\`.`,
      )
    }
    throw new Error(`Cannot read secrets store ${path}: ${code ?? 'unknown error'}`)
  }
  const key = resolve(path)
  const cached = storeCache.get(key)
  if (cached?.signature === signature) return cached.store
  let raw: string
  try {
    raw = readFileSync(path, 'utf-8')
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'unknown error'
    throw new Error(`Cannot read secrets store ${path}: ${code}`)
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid secrets store ${path}: malformed JSON`)
  }
  const envelope = data as SecretEnvelope
  if (
    typeof envelope !== 'object' ||
    envelope === null ||
    envelope.version !== STORE_VERSION ||
    envelope.kdf !== 'scrypt'
  ) {
    throw new Error(
      `Invalid secrets store ${path}: expected version ${STORE_VERSION} with kdf "scrypt" (a v2 store predates the secrets rename, run \`mt vault secrets-init\` and add its secrets again)`,
    )
  }
  if (envelope.n !== SECRET_KDF_N || envelope.r !== SECRET_KDF_R || envelope.p !== SECRET_KDF_P) {
    throw new Error(
      `Invalid secrets store ${path}: unsupported scrypt parameters (expected n/r/p ${SECRET_KDF_N}/${SECRET_KDF_R}/${SECRET_KDF_P})`,
    )
  }
  const store = decryptStore(envelope, password, path)
  storeCache.set(key, { signature, store })
  return store
}

function getSecret(name: string, env: Env): string {
  const id = name.trim()
  if (id === '') throw new Error('Invalid secrets store reference: missing entry name')
  const path = defaultSecretStorePath(env)
  const store = openStore(path, requirePassword(env))
  const stored = Object.hasOwn(store.secrets, id) ? store.secrets[id] : undefined
  if (stored === undefined) {
    throw new Error(
      `Secrets store entry "${id}" not found. Check the name or run \`mt vault secrets-list\`.`,
    )
  }
  const key = Object.hasOwn(store.keys, stored.kid) ? store.keys[stored.kid] : undefined
  if (key === undefined) {
    throw new Error(
      `Secrets store secret "${id}" is sealed with encryption key "${stored.kid}", which is not in the keyring`,
    )
  }
  try {
    const data: unknown = JSON.parse(
      gcmOpen(key, stored, Buffer.from(`${SECRET_AAD_PREFIX}:${stored.kid}:${id}`, 'utf-8')),
    )
    if (!isRecord(data) || typeof data.secret !== 'string') throw new Error('shape')
    return data.secret
  } catch {
    throw new Error(`Secrets store secret "${id}" cannot be decrypted: corrupted or tampered`)
  }
}

/**
 * Resolve one vault key value: non-`secrets:` values pass through unchanged; refs
 * resolve against the configured store. Disabled with `MT_SECRETS=false`.
 */
export function resolveSecretValue(value: string, env: Env = process.env): string {
  if (!isStoreRef(value) || secretsDisabled(env)) return value
  const id = value.slice(SECRET_REF_PREFIX.length).replace(/^\/\//, '')
  if (id.trim() === '') {
    throw new Error('Invalid secrets store secret reference "secrets:" (missing entry name)')
  }
  return getSecret(id, env)
}
