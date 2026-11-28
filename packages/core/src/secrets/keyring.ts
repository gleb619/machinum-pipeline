import type {
  AddSecretKeyOptions,
  GenerateSecretKeyOptions,
  RotateSecretKeysOptions,
  SecretKeyInfo,
  SecretKeyringOptions,
} from '../types.js'
import { type StoreData, type StoredSecret, deriveKey, openSecret, sealSecret } from './crypto.js'
import { checkKid, freshKeyMaterial, nextKid, requireKey, withKey } from './keys.js'
import type { Env } from './paths.js'
import { locate, openOrNewStore, openStore, writeStore } from './store.js'

// ---- keyring management ----------------------------------------------------------------

export async function mutateKeyring(
  options: SecretKeyringOptions,
  env: Env,
  fn: (store: StoreData, path: string) => StoreData,
): Promise<string> {
  const { path, password } = await locate(options, env)
  const next = fn(await openOrNewStore(path, password), path)
  await writeStore(path, next, password)
  return path
}

/** Keys in the keyring with status and per-key secret counts — never key material. */
export async function listSecretKeys(
  options: SecretKeyringOptions = {},
  env: Env = process.env,
): Promise<SecretKeyInfo[]> {
  const { path, password } = await locate(options, env)
  const store = await openStore(path, password)
  return Object.entries(store.keyring.keys)
    .map(([kid, record]) => {
      const info: SecretKeyInfo = {
        kid,
        status: record.status,
        createdAt: record.createdAt,
        secrets: Object.values(store.secrets).filter((s) => s.kid === kid).length,
      }
      if (record.note !== undefined) info.note = record.note
      return info
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.kid.localeCompare(b.kid))
}

/** Generate a random 256-bit encryption key and add it to the keyring. */
export async function generateSecretKey(
  options: GenerateSecretKeyOptions = {},
  env: Env = process.env,
): Promise<{ path: string; kid: string; active: boolean }> {
  let kid = ''
  let active = false
  const path = await mutateKeyring(options, env, (store, p) => {
    kid = options.kid !== undefined ? checkKid(options.kid) : nextKid(store.keyring)
    const keyring = withKey(
      store.keyring,
      kid,
      freshKeyMaterial(),
      options.activate !== false,
      options.note,
      p,
    )
    active = keyring.keys[kid]?.status === 'active'
    return { keyring, secrets: store.secrets }
  })
  return { path, kid, active }
}

const SUPPLIED_KEY_SALT = 'mt-secrets-v3-supplied-key:'
const MIN_PASSPHRASE_LENGTH = 12

/**
 * Turn user-supplied encryption-key text into 32 bytes. Accepted: 64 hex characters, or
 * base64 of exactly 32 bytes (44 chars with padding / 43 without); anything else is treated
 * as a passphrase (at least 12 characters) and stretched with scrypt (same parameters as the
 * master password KDF, salt `mt-secrets-v3-supplied-key:<kid>`).
 */
export function parseSuppliedSecretKey(text: string, kid: string): Buffer {
  const value = text.replace(/\r?\n$/, '')
  if (value === '') throw new Error('Supplied encryption key must be non-empty')
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex')
  if (/^[A-Za-z0-9+/]{43}=?$/.test(value)) {
    const raw = Buffer.from(value, 'base64')
    if (raw.length === 32) return raw
  }
  if (value.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `Supplied encryption key is not 64 hex characters or 32 bytes of base64, and too short to be a passphrase (minimum ${MIN_PASSPHRASE_LENGTH} characters)`,
    )
  }
  return deriveKey(value, Buffer.from(`${SUPPLIED_KEY_SALT}${kid}`, 'utf-8'))
}

/** Add a user-supplied encryption key to the keyring. */
export async function addSecretKey(
  options: AddSecretKeyOptions,
  env: Env = process.env,
): Promise<{ path: string; kid: string; active: boolean }> {
  const kid = checkKid(options.kid)
  const material = parseSuppliedSecretKey(options.key, kid)
  let active = false
  const path = await mutateKeyring(options, env, (store, p) => {
    const keyring = withKey(
      store.keyring,
      kid,
      material,
      options.activate !== false,
      options.note,
      p,
    )
    active = keyring.keys[kid]?.status === 'active'
    return { keyring, secrets: store.secrets }
  })
  return { path, kid, active }
}

/** Make `kid` the active encryption key for new writes (the previous one becomes retired). */
export async function useSecretKey(
  kid: string,
  options: SecretKeyringOptions = {},
  env: Env = process.env,
): Promise<string> {
  const id = checkKid(kid)
  return mutateKeyring(options, env, (store, path) => {
    requireKey(store.keyring, id, path)
    const keys: Record<string, StoreData['keyring']['keys'][string]> = {}
    for (const [k, record] of Object.entries(store.keyring.keys)) {
      keys[k] = { ...record, status: k === id ? 'active' : 'retired' }
    }
    return { keyring: { keys }, secrets: store.secrets }
  })
}

/** Retire a key: it still decrypts existing secrets but is never used for new writes. */
export async function retireSecretKey(
  kid: string,
  options: SecretKeyringOptions = {},
  env: Env = process.env,
): Promise<string> {
  const id = checkKid(kid)
  return mutateKeyring(options, env, (store, path) => {
    const record = requireKey(store.keyring, id, path)
    if (record.status === 'active') {
      throw new Error(
        `Encryption key "${id}" is active: activate another key first (secrets-keyring use)`,
      )
    }
    return store
  })
}

/**
 * Remove a key from the keyring. Refused while any secret is still sealed with it unless
 * `force` (those secrets become undecryptable), and always refused for the active key.
 */
export async function removeSecretKey(
  kid: string,
  options: SecretKeyringOptions & { force?: boolean } = {},
  env: Env = process.env,
): Promise<string> {
  const id = checkKid(kid)
  return mutateKeyring(options, env, (store, path) => {
    const record = requireKey(store.keyring, id, path)
    if (record.status === 'active') {
      throw new Error(
        `Encryption key "${id}" is active: activate another key first (secrets-keyring use)`,
      )
    }
    const used = Object.values(store.secrets).filter((s) => s.kid === id).length
    if (used > 0 && options.force !== true) {
      throw new Error(
        `Encryption key "${id}" still seals ${used} secret${used === 1 ? '' : 's'}: re-encrypt them first (secrets-keyring rotate --reencrypt) or pass --force`,
      )
    }
    const keys = { ...store.keyring.keys }
    Reflect.deleteProperty(keys, id)
    return { keyring: { keys }, secrets: store.secrets }
  })
}

/**
 * Generate a new encryption key, activate it and (with `reencrypt`) re-seal every secret
 * under it. Without `reencrypt`, existing secrets stay readable under their old key.
 */
export async function rotateSecretKeys(
  options: RotateSecretKeysOptions = {},
  env: Env = process.env,
): Promise<{ path: string; kid: string; reencrypted: number }> {
  let kid = ''
  let reencrypted = 0
  const path = await mutateKeyring(options, env, (store, p) => {
    kid = options.kid !== undefined ? checkKid(options.kid) : nextKid(store.keyring)
    const keyring = withKey(store.keyring, kid, freshKeyMaterial(), true, options.note, p)
    if (options.reencrypt !== true) return { keyring, secrets: store.secrets }
    const secrets: Record<string, StoredSecret> = {}
    for (const [name, stored] of Object.entries(store.secrets)) {
      const payload = openSecret(store.keyring, name, stored)
      secrets[name] = sealSecret(keyring, kid, name, payload, stored.createdAt, stored.rotatedAt)
      reencrypted++
    }
    return { keyring, secrets }
  })
  return { path, kid, reencrypted }
}
