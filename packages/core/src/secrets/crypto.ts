import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import {
  SECRET_AAD_PREFIX,
  SECRET_KDF_N,
  SECRET_KDF_P,
  SECRET_KDF_R,
  SECRET_MAXMEM,
  STORE_VERSION,
} from '../constants.js'

/**
 * Store format v3 (keyring, envelope encryption): the master password (scrypt) unlocks a
 * keyring of named 256-bit ENCRYPTION keys (`kid`); each secret is sealed with AES-256-GCM
 * under one of those keys and records its `kid`, so different secrets can use different
 * keys and a key can be rotated or retired. Terminology: "master password" unlocks the store,
 * "encryption key" (kid) encrypts secrets, "secret" is the stored value (API key, token).
 *
 * v3 renamed the backend (refs, env vars, file name) and the AAD strings with it, so a v2
 * store cannot be opened; its secrets must be added again.
 *
 * Errors name the path and entry only — never a password, encryption key or secret value.
 */

// constants-allow: value derived from runtime/module state
const KEYRING_AAD = Buffer.from('mt-secrets-v3-keyring', 'ascii')

export interface KeyRecord {
  /** base64 256-bit encryption key */
  key: string
  createdAt: string
  status: 'active' | 'retired'
  note?: string
}

export interface Keyring {
  keys: Record<string, KeyRecord>
}

export interface StoredSecret {
  kid: string
  iv: string
  tag: string
  ciphertext: string
  createdAt: string
  rotatedAt?: string
}

export interface SecretPayload {
  secret: string
  username?: string
  url?: string
  notes?: string
}

export interface StoreData {
  keyring: Keyring
  secrets: Record<string, StoredSecret>
}

export interface SecretEnvelope {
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

export function deriveKey(password: string, salt: Buffer): Buffer {
  return scryptSync(password, salt, 32, {
    N: SECRET_KDF_N,
    r: SECRET_KDF_R,
    p: SECRET_KDF_P,
    maxmem: SECRET_MAXMEM,
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function validateEnvelope(data: unknown, path: string): SecretEnvelope {
  const fail = (msg: string): never => {
    throw new Error(`Invalid secrets store ${path}: ${msg}`)
  }
  if (!isRecord(data)) fail('expected a JSON object')
  const env = data as Record<string, unknown>
  if (env.version !== STORE_VERSION) {
    fail(
      `"version" must be ${STORE_VERSION}: a v2 store predates the secrets rename, run \`mt vault secrets-init\` and add its secrets again`,
    )
  }
  if (env.kdf !== 'scrypt') fail('"kdf" must be "scrypt"')
  for (const key of ['n', 'r', 'p'] as const) {
    if (typeof env[key] !== 'number' || !Number.isInteger(env[key]) || (env[key] as number) <= 0) {
      fail(`"${key}" must be a positive integer`)
    }
  }
  if (env.n !== SECRET_KDF_N || env.r !== SECRET_KDF_R || env.p !== SECRET_KDF_P) {
    fail(
      `"n"/"r"/"p" must be ${SECRET_KDF_N}/${SECRET_KDF_R}/${SECRET_KDF_P} (fixed KDF parameters)`,
    )
  }
  for (const key of ['salt', 'iv', 'tag', 'ciphertext'] as const) {
    if (typeof env[key] !== 'string') fail(`"${key}" must be a base64 string`)
  }
  if (!isRecord(env.secrets)) fail('"secrets" must be an object')
  for (const stored of Object.values(env.secrets as Record<string, unknown>)) {
    if (!isRecord(stored)) fail('every secret must be an object')
    for (const key of ['kid', 'iv', 'tag', 'ciphertext', 'createdAt'] as const) {
      if (typeof (stored as Record<string, unknown>)[key] !== 'string') {
        fail(`every secret needs a string "${key}"`)
      }
    }
  }
  return env as unknown as SecretEnvelope
}

/** One sanitized error for every decrypt/parse failure — never echoes password or content. */
export function openFailure(path: string): Error {
  return new Error(
    `Cannot open secrets store ${path}: wrong master password, or a corrupted/tampered file`,
  )
}

function gcmOpen(key: Buffer, iv: string, tag: string, ciphertext: string, aad: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'))
  decipher.setAAD(aad)
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf-8')
}

function gcmSeal(key: Buffer, plaintext: string, aad: Buffer) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(aad)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()])
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  }
}

function secretAad(name: string, kid: string): Buffer {
  return Buffer.from(`${SECRET_AAD_PREFIX}:${kid}:${name}`, 'utf-8')
}

export function unlockKeyring(envelope: SecretEnvelope, password: string, path: string): Keyring {
  let data: unknown
  try {
    const key = deriveKey(password, Buffer.from(envelope.salt, 'base64'))
    data = JSON.parse(gcmOpen(key, envelope.iv, envelope.tag, envelope.ciphertext, KEYRING_AAD))
  } catch {
    throw openFailure(path)
  }
  if (!isRecord(data) || !isRecord(data.keys)) throw openFailure(path)
  for (const record of Object.values(data.keys)) {
    if (
      !isRecord(record) ||
      typeof record.key !== 'string' ||
      typeof record.createdAt !== 'string' ||
      (record.status !== 'active' && record.status !== 'retired')
    ) {
      throw openFailure(path)
    }
  }
  return data as unknown as Keyring
}

function wrapKeyring(keyring: Keyring, password: string) {
  const salt = randomBytes(16)
  return {
    salt: salt.toString('base64'),
    ...gcmSeal(deriveKey(password, salt), JSON.stringify(keyring), KEYRING_AAD),
  }
}

export function buildEnvelope(store: StoreData, password: string): SecretEnvelope {
  return {
    version: STORE_VERSION,
    kdf: 'scrypt',
    n: SECRET_KDF_N,
    r: SECRET_KDF_R,
    p: SECRET_KDF_P,
    ...wrapKeyring(store.keyring, password),
    secrets: store.secrets,
  }
}

export function keyMaterial(keyring: Keyring, kid: string, name: string): Buffer {
  const record = Object.hasOwn(keyring.keys, kid) ? keyring.keys[kid] : undefined
  if (record === undefined) {
    throw new Error(
      `Secrets store secret "${name}" is sealed with encryption key "${kid}", which is not in the keyring`,
    )
  }
  return Buffer.from(record.key, 'base64')
}

export function openSecret(keyring: Keyring, name: string, stored: StoredSecret): SecretPayload {
  const key = keyMaterial(keyring, stored.kid, name)
  try {
    const data: unknown = JSON.parse(
      gcmOpen(key, stored.iv, stored.tag, stored.ciphertext, secretAad(name, stored.kid)),
    )
    if (!isRecord(data) || typeof data.secret !== 'string') throw new Error('shape')
    return data as unknown as SecretPayload
  } catch {
    throw new Error(`Secrets store secret "${name}" cannot be decrypted: corrupted or tampered`)
  }
}

export function sealSecret(
  keyring: Keyring,
  kid: string,
  name: string,
  payload: SecretPayload,
  createdAt: string,
  rotatedAt?: string,
): StoredSecret {
  const sealed = gcmSeal(
    keyMaterial(keyring, kid, name),
    JSON.stringify(payload),
    secretAad(name, kid),
  )
  const stored: StoredSecret = { kid, ...sealed, createdAt }
  if (rotatedAt !== undefined) stored.rotatedAt = rotatedAt
  return stored
}
