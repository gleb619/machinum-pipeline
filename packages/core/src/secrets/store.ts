import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { atomicWriteFile } from '../atomic.js'
import { readJsonOrThrow } from '../json-file.js'
import type { CreateSecretStoreOptions } from '../types.js'
import { type StoreData, buildEnvelope, unlockKeyring, validateEnvelope } from './crypto.js'
import { freshKeyMaterial, withKey } from './keys.js'
import { type Env, defaultSecretStorePath, requirePassword } from './paths.js'

interface CacheEntry {
  signature: string
  store: Promise<StoreData>
}

const storeCache = new Map<string, CacheEntry>()

/** Forget a cached store (all paths when omitted). */
export function resetSecretStoreCache(path?: string): void {
  if (path === undefined) storeCache.clear()
  else storeCache.delete(resolve(path))
}

async function fileSignature(path: string): Promise<string> {
  const info = await stat(path)
  return `${info.mtimeMs}:${info.size}`
}

/**
 * The configured secrets store file does not exist. Callers that load vault refs
 * leniently treat this like "entry not found": an optional store that was never
 * provisioned must not warn on every run; resolving a ref that actually needs it
 * still throws (see resolveVaultRef).
 */
export class SecretStoreMissingError extends Error {
  constructor(readonly path: string) {
    super(
      `Secrets store not found at ${path}. Set MT_SECRETS_PATH or add a secret with \`mt vault secrets-add <name>\`.`,
    )
    this.name = 'SecretStoreMissingError'
  }
}

/**
 * Open (and memoize per path + mtime + size + password fingerprint) the configured
 * store. Concurrent callers share one load; a failed load is not cached. Never mutate the
 * returned value: writers clone first.
 */
export async function openStore(path: string, password: string): Promise<StoreData> {
  let signature: string
  try {
    const fingerprint = createHash('sha256').update(password).digest('hex')
    signature = `${await fileSignature(path)}:${fingerprint}`
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'ENOENT') throw new SecretStoreMissingError(path)
    throw new Error(`Cannot read secrets store ${path}: ${code ?? 'unknown error'}`)
  }
  const key = resolve(path)
  const cached = storeCache.get(key)
  if (cached?.signature === signature) return cached.store
  const store = (async (): Promise<StoreData> => {
    const data = await readJsonOrThrow(path, 'secrets store')
    const envelope = validateEnvelope(data, path)
    return { keyring: unlockKeyring(envelope, password, path), secrets: envelope.secrets }
  })()
  storeCache.set(key, { signature, store })
  store.catch(() => {
    if (storeCache.get(key)?.store === store) storeCache.delete(key)
  })
  return store
}

/** Like {@link openStore}, but a missing file yields a fresh store with one generated key. */
export async function openOrNewStore(path: string, password: string): Promise<StoreData> {
  try {
    await stat(path)
  } catch (err) {
    if ((err as { code?: string }).code === 'ENOENT') return newStore(path)
    throw err
  }
  return openStore(path, password)
}

export function newStore(path: string): StoreData {
  return {
    keyring: withKey({ keys: {} }, 'k1', freshKeyMaterial(), true, undefined, path),
    secrets: {},
  }
}

export async function writeStore(path: string, store: StoreData, password: string): Promise<void> {
  const envelope = buildEnvelope(store, password)
  await atomicWriteFile(path, `${JSON.stringify(envelope, null, 2)}\n`, {
    mode: 0o600,
    createParent: true,
  })
  resetSecretStoreCache(path)
}

export interface StoreLocation {
  path: string
  password: string
}

export async function locate(
  options: { path?: string; password?: string },
  env: Env,
): Promise<StoreLocation> {
  return {
    path: resolve(options.path ?? defaultSecretStorePath(env)),
    password: await requirePassword(env, options.password),
  }
}

/** Create an empty store with one generated active key (mode 0600, atomic). */
export async function createSecretStore(
  options: CreateSecretStoreOptions = {},
  env: Env = process.env,
): Promise<string> {
  const path = resolve(options.path ?? defaultSecretStorePath(env))
  try {
    await stat(path)
    throw new Error(`Secrets store already exists: ${path} (remove it first or pick --path)`)
  } catch (err) {
    if ((err as { code?: string }).code !== 'ENOENT') throw err
  }
  const password = await requirePassword(env, options.password)
  await writeStore(path, newStore(path), password)
  return path
}

export function cleanName(name: string): string {
  return name
    .trim()
    .replace(/^secrets:\/\//, '')
    .replace(/^secrets:/, '')
}
