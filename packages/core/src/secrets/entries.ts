import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { atomicWriteFile } from '../atomic.js'
import type {
  EmbedEntryInfo,
  EmbedSecret,
  RekeyEmbedOptions,
  RotateEmbedSecretOptions,
  SetEmbedSecretInput,
  SetEmbedSecretOptions,
} from '../types.js'
import {
  buildEnvelope,
  openSecret,
  sealSecret,
  type SecretPayload,
  unlockKeyring,
  validateEnvelope,
} from './crypto.js'
import { activeKid, checkKid } from './keys.js'
import {
  type Env,
  EMBED_REF_PREFIX,
  defaultEmbedPath,
  embedDisabled,
  isEmbedRef,
  requirePassword,
} from './paths.js'
import {
  cleanName,
  locate,
  openOrNewStore,
  openStore,
  resetEmbedCache,
  writeStore,
} from './store.js'

/**
 * Add a secret to the store; the store file (with a generated encryption key) is created on
 * first use. An existing name is an error unless `overwrite` is set.
 */
export async function setEmbedSecret(
  input: SetEmbedSecretInput,
  options: SetEmbedSecretOptions = {},
  env: Env = process.env,
): Promise<{ path: string; kid: string }> {
  const name = input.name.trim()
  if (name === '') throw new Error('Embedded store entry name must be non-empty')
  const { path, password } = await locate(options, env)
  const store = await openOrNewStore(path, password)
  const previous = Object.hasOwn(store.secrets, name) ? store.secrets[name] : undefined
  if (previous !== undefined && options.overwrite !== true) {
    throw new Error(
      `Embedded store entry "${name}" already exists in ${path} (use --force to overwrite)`,
    )
  }
  const kid = options.kid !== undefined ? checkKid(options.kid) : activeKid(store.keyring)
  const payload: SecretPayload = { secret: input.secret }
  if (input.username !== undefined) payload.username = input.username
  if (input.url !== undefined) payload.url = input.url
  if (input.notes !== undefined) payload.notes = input.notes
  const now = new Date().toISOString()
  const sealed = sealSecret(
    store.keyring,
    kid,
    name,
    payload,
    previous?.createdAt ?? now,
    previous !== undefined ? now : undefined,
  )
  await writeStore(
    path,
    { keyring: store.keyring, secrets: { ...store.secrets, [name]: sealed } },
    password,
  )
  return { path, kid }
}

/** Read one secret by entry name (decrypted with the encryption key it records). */
export async function getEmbedSecret(name: string, env: Env = process.env): Promise<EmbedSecret> {
  const id = cleanName(name)
  if (id === '') throw new Error('Invalid embedded store reference: missing entry name')
  const path = defaultEmbedPath(env)
  const password = await requirePassword(env, undefined)
  const store = await openStore(path, password)
  const stored = Object.hasOwn(store.secrets, id) ? store.secrets[id] : undefined
  if (stored === undefined) {
    throw new Error(
      `Embedded store entry "${id}" not found. Check the name or run \`mt vault embed-list\`.`,
    )
  }
  const payload = openSecret(store.keyring, id, stored)
  const secret: EmbedSecret = { name: id, secret: payload.secret, kid: stored.kid }
  if (payload.username !== undefined) secret.username = payload.username
  if (payload.url !== undefined) secret.url = payload.url
  if (payload.notes !== undefined) secret.notes = payload.notes
  return secret
}

/** List entry metadata (names, kids, timestamps) — never secrets. Sorted by name. */
export async function listEmbedEntries(env: Env = process.env): Promise<EmbedEntryInfo[]> {
  const path = defaultEmbedPath(env)
  const password = await requirePassword(env, undefined)
  const store = await openStore(path, password)
  return Object.entries(store.secrets)
    .map(([name, stored]) => {
      const payload = openSecret(store.keyring, name, stored)
      const info: EmbedEntryInfo = { name, kid: stored.kid, createdAt: stored.createdAt }
      if (stored.rotatedAt !== undefined) info.rotatedAt = stored.rotatedAt
      if (payload.username !== undefined) info.username = payload.username
      if (payload.url !== undefined) info.url = payload.url
      if (payload.notes !== undefined) info.notes = payload.notes
      return info
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Resolve one vault key value: non-`embed:` values pass through unchanged; refs are
 * resolved against the configured store. Disabled with `MT_EMBED=false`.
 */
export async function resolveEmbedValue(value: string, env: Env = process.env): Promise<string> {
  if (!isEmbedRef(value) || embedDisabled(env)) return value
  const id = value.slice(EMBED_REF_PREFIX.length).replace(/^\/\//, '')
  if (id.trim() === '') {
    throw new Error('Invalid embedded store secret reference "embed:" (missing entry name)')
  }
  const secret = await getEmbedSecret(id, env)
  return secret.secret
}

/**
 * Replace the value of an existing entry, keeping its name (so `embed:<name>` refs stay
 * valid) and other metadata, and seal it under the ACTIVE encryption key. Stamps `rotatedAt`.
 */
export async function rotateEmbedSecret(
  input: { name: string; secret: string },
  options: RotateEmbedSecretOptions = {},
  env: Env = process.env,
): Promise<{ path: string; kid: string; rotatedAt: string }> {
  const name = cleanName(input.name)
  if (name === '') throw new Error('Embedded store entry name must be non-empty')
  if (input.secret === '') throw new Error('New secret value must be non-empty')
  const { path, password } = await locate(options, env)
  const store = await openStore(path, password)
  const previous = Object.hasOwn(store.secrets, name) ? store.secrets[name] : undefined
  if (previous === undefined) {
    throw new Error(
      `Embedded store entry "${name}" not found in ${path} (add it with \`mt vault embed-add ${name}\`)`,
    )
  }
  const payload: SecretPayload = {
    ...openSecret(store.keyring, name, previous),
    secret: input.secret,
  }
  const kid = activeKid(store.keyring)
  const rotatedAt = new Date().toISOString()
  const sealed = sealSecret(store.keyring, kid, name, payload, previous.createdAt, rotatedAt)
  await writeStore(
    path,
    { keyring: store.keyring, secrets: { ...store.secrets, [name]: sealed } },
    password,
  )
  return { path, kid, rotatedAt }
}

/**
 * Change the master password: the keyring is re-wrapped under the new password (fresh salt
 * and nonce). Works from the built-in default password or any custom one. The current
 * password is checked first (a wrong one changes nothing), the result is verified by
 * unlocking the temp file with the new password, then renamed over the store (atomic,
 * mode 0600). Secrets stay sealed under their encryption keys; run
 * {@link rotateEmbedKeys} with `reencrypt` afterwards to also replace the key material.
 */
export async function rekeyEmbedStore(
  options: RekeyEmbedOptions,
  env: Env = process.env,
): Promise<{ path: string; entries: number }> {
  const path = resolve(options.path ?? defaultEmbedPath(env))
  const current = await requirePassword(env, options.currentPassword)
  if (options.newPassword === '') {
    throw new Error('New embedded store master password must be non-empty')
  }
  if (options.newPassword === current) {
    throw new Error('New master password is identical to the current one: nothing to rotate')
  }
  resetEmbedCache(path)
  const store = await openStore(path, current)
  const envelope = buildEnvelope(store, options.newPassword)
  await atomicWriteFile(path, `${JSON.stringify(envelope, null, 2)}\n`, {
    mode: 0o600,
    verify: async (tmp) => {
      const written = validateEnvelope(JSON.parse(await readFile(tmp, 'utf-8')), tmp)
      const keyring = unlockKeyring(written, options.newPassword, path)
      if (
        JSON.stringify(keyring) !== JSON.stringify(store.keyring) ||
        JSON.stringify(written.secrets) !== JSON.stringify(store.secrets)
      ) {
        throw new Error(`Re-key verification failed for ${path}: store left unchanged`)
      }
    },
  })
  resetEmbedCache(path)
  return { path, entries: Object.keys(store.secrets).length }
}
