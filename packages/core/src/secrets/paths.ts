import { randomBytes } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { atomicWriteFile } from '../atomic.js'
import { createConsoleLogger } from '../logging.js'
import type { MasterKeyPaths, MasterKeyResolution, WriteMasterKeyOptions } from '../types.js'

/**
 * Encrypted secrets store backend for vault secrets.
 *
 * A vault `apiKey` / `apiKeys[]` value of the form `secrets:<name>` is a reference into a
 * small JSON file encrypted with AES-256-GCM, resolved in memory at load time. The vault
 * file on disk keeps the reference; resolved values are never written back.
 *
 * Pure Node stdlib: `node:crypto` (scrypt KDF + AES-256-GCM) — no dependencies, no native
 * addons, no external binaries.
 *
 * Configuration (environment):
 * - `MT_SECRETS_PATH`          store path (default `$MT_HOME|~/.mt/secrets.json`)
 * - `MT_SECRETS_PASSWORD`      master password
 * - `MT_SECRETS_PASSWORD_FILE` master password read from a file (trailing newline stripped)
 * - `MT_PROJECT_ROOT`        project root for the `.mt/master.key` lookup (default: cwd)
 *
 * Master-password resolution order (first hit wins): `MT_SECRETS_PASSWORD` >
 * `MT_SECRETS_PASSWORD_FILE` > project `<root>/.mt/master.key` > user
 * `$MT_HOME|~/.mt/master.key` > built-in {@link DEFAULT_SECRET_PASSWORD} (one-time warning —
 * the store is then only obfuscated, not protected). `mt init` and
 * `mt vault master-key generate` create a random master key file.
 * - `MT_SECRETS=false`         disable resolution entirely (refs pass through)
 */

const logger = createConsoleLogger()

export const SECRET_REF_PREFIX = 'secrets:'

/**
 * Built-in fallback master password, used when neither `MT_SECRETS_PASSWORD` nor
 * `MT_SECRETS_PASSWORD_FILE` is set so `secrets:` works out of the box. It is public, so a store
 * encrypted with it is only obfuscated, not protected.
 */
export const DEFAULT_SECRET_PASSWORD = 'mt-secrets-default-password-NOT-SECRET'

export const DEFAULT_SECRET_WARNING =
  'mt: secrets store uses the built-in default password: secrets are only obfuscated, not protected. Run `mt vault master-key generate --rekey` to create a private master key and re-encrypt the store with it (or set MT_SECRETS_PASSWORD / MT_SECRETS_PASSWORD_FILE; `mt vault secrets-rekey` changes the password explicitly).'

let defaultWarned = false

/** Forget that the default-password warning was shown (tests). */
export function resetSecretDefaultWarning(): void {
  defaultWarned = false
}

function warnDefaultPassword(): void {
  if (defaultWarned) return
  defaultWarned = true
  logger.warn(DEFAULT_SECRET_WARNING)
}

const warnedKeyFiles = new Set<string>()

/** Forget which master-key files already produced a permissions warning (tests). */
export function resetMasterKeyWarnings(): void {
  warnedKeyFiles.clear()
}

export type Env = Record<string, string | undefined>

/** Default store path: `$MT_SECRETS_PATH`, else `$MT_HOME|~/.mt/secrets.json`. */
export function defaultSecretStorePath(env: Env = process.env): string {
  const explicit = env.MT_SECRETS_PATH
  if (explicit) return resolve(explicit)
  return join(env.MT_HOME || join(env.HOME || homedir(), '.mt'), 'secrets.json')
}

/** True when a vault value is a secrets-store secret reference. */
export function isStoreRef(value: string): boolean {
  return value.startsWith(SECRET_REF_PREFIX)
}

/** Resolution is disabled with `MT_SECRETS=false`. */
export function secretsDisabled(env: Env = process.env): boolean {
  return env.MT_SECRETS === 'false'
}

/** True when a master password is explicitly configured via env (not a key file or the built-in default). */
export function secretsCredentialsConfigured(env: Env = process.env): boolean {
  return Boolean(env.MT_SECRETS_PASSWORD || env.MT_SECRETS_PASSWORD_FILE)
}

/** Where the active master password comes from. */
export type MasterKeySource = 'env' | 'env-file' | 'project' | 'user' | 'default'

/** Candidate master-key file locations: project `<root>/.mt/master.key`, user `$MT_HOME|~/.mt/master.key`. */
export function masterKeyPaths(env: Env = process.env): MasterKeyPaths {
  const root = resolve(env.MT_PROJECT_ROOT || process.cwd())
  return {
    project: join(root, '.mt', 'master.key'),
    user: join(env.MT_HOME || join(env.HOME || homedir(), '.mt'), 'master.key'),
  }
}

/** Permission bits beyond the owner (group/other) make a key file readable by others. */
export async function masterKeyFileTooOpen(path: string): Promise<boolean> {
  if (process.platform === 'win32') return false
  try {
    return ((await stat(path)).mode & 0o077) !== 0
  } catch {
    return false
  }
}

async function readKeyFile(path: string): Promise<string | undefined> {
  let raw: string
  try {
    raw = await readFile(path, 'utf-8')
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
    throw new Error(`Cannot read master key file ${path}: ${code ?? 'unknown error'}`)
  }
  if (await masterKeyFileTooOpen(path)) {
    if (!warnedKeyFiles.has(path)) {
      warnedKeyFiles.add(path)
      logger.warn(
        `mt: master key file ${path} is readable by other users: run \`chmod 600 ${path}\``,
      )
    }
  }
  const key = raw.trim()
  if (key === '') throw new Error(`Master key file ${path} is empty: regenerate it`)
  return key
}

/**
 * Resolve the master password without the default fallback; `undefined` when nothing is
 * configured. Order: explicit > `MT_SECRETS_PASSWORD` > `MT_SECRETS_PASSWORD_FILE` > project key
 * file > user key file.
 */
export async function resolveMasterKey(
  env: Env = process.env,
  explicit?: string,
): Promise<MasterKeyResolution | undefined> {
  if (explicit !== undefined) return { source: 'env', password: explicit }
  if (env.MT_SECRETS_PASSWORD !== undefined) {
    return { source: 'env', password: env.MT_SECRETS_PASSWORD }
  }
  const file = env.MT_SECRETS_PASSWORD_FILE
  if (file) {
    try {
      const password = (await readFile(resolve(file), 'utf-8')).replace(/\r?\n$/, '')
      return { source: 'env-file', path: resolve(file), password }
    } catch (err) {
      const code = (err as { code?: string }).code ?? 'unknown error'
      throw new Error(`Cannot read MT_SECRETS_PASSWORD_FILE ${resolve(file)}: ${code}`)
    }
  }
  const paths = masterKeyPaths(env)
  const project = await readKeyFile(paths.project)
  if (project !== undefined) return { source: 'project', path: paths.project, password: project }
  const user = await readKeyFile(paths.user)
  if (user !== undefined) return { source: 'user', path: paths.user, password: user }
  return undefined
}

export async function requirePassword(env: Env, explicit: string | undefined): Promise<string> {
  const resolved = await resolveMasterKey(env, explicit)
  if (resolved === undefined) {
    warnDefaultPassword()
    return DEFAULT_SECRET_PASSWORD
  }
  if (resolved.password === '') {
    throw new Error(
      'Secrets store master password must be non-empty: fix MT_SECRETS_PASSWORD (or MT_SECRETS_PASSWORD_FILE), or unset both to use a master key file or the built-in default',
    )
  }
  return resolved.password
}

/** A fresh random 256-bit master key, base64url (43 chars, no padding). */
export function generateMasterKey(): string {
  return randomBytes(32).toString('base64url')
}

/**
 * Write a master key file atomically (temp + rename, mode 0600, parent dir 0700 when
 * created). Refuses to overwrite an existing file unless `force` — silently replacing a key
 * would make every secret sealed under it unrecoverable. Returns the path only; the key is
 * never returned or printed.
 */
export async function writeMasterKeyFile(
  path: string,
  options: WriteMasterKeyOptions = {},
): Promise<{ path: string }> {
  const target = resolve(path)
  if (!options.force) {
    const exists = await stat(target).then(
      () => true,
      () => false,
    )
    if (exists) {
      throw new Error(
        `Master key file ${target} already exists: refusing to overwrite (a replaced key makes secrets sealed under it unrecoverable). Use --force only after re-keying the store.`,
      )
    }
  }
  await atomicWriteFile(target, `${options.key ?? generateMasterKey()}\n`, {
    mode: 0o600,
    createParent: true,
    parentMode: 0o700,
  })
  return { path: target }
}

/** The active source for the secrets master password (`default` when nothing is configured). Never exposes the key. */
export async function masterKeyStatus(
  env: Env = process.env,
): Promise<{ source: MasterKeySource; path?: string; tooOpen: boolean }> {
  const resolved = await resolveMasterKey(env)
  if (resolved === undefined) return { source: 'default', tooOpen: false }
  return {
    source: resolved.source,
    ...(resolved.path !== undefined && { path: resolved.path }),
    tooOpen: resolved.path !== undefined && (await masterKeyFileTooOpen(resolved.path)),
  }
}
