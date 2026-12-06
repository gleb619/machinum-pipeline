import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { atomicWriteFile } from './atomic.js'
import { SECRET_REF_PREFIXES } from './constants.js'
import { readJsonOrThrow } from './json-file.js'
import { formatLogLine } from './logging.js'
import { SecretStoreMissingError, isStoreRef, resolveSecretValue } from './secrets.js'
import type { LoadVaultOptions, ResolvedVaultRef, Vault, VaultEntry, VaultRef } from './types.js'

/**
 * Vault — gitignored store of sensitive LLM endpoint data (URLs, keys, headers).
 * Loaded from `~/.mt/vault.json`, then `<dir>/.mt/vault.json` for the run root and every
 * ancestor up to the git top-level; never serialized into checkpoints, meta or logs.
 * Error messages never echo secret values.
 *
 * `apiKey` / `apiKeys[]` values must be secret references, never plaintext:
 * `vlt:<name>` (vlt CLI), `keepass:<title|uuid>` (KeePass database) or `secrets:<name>`
 * (encrypted secrets store, the default backend). A plaintext entry is kept at load and
 * reported once, so a stale entry cannot block a run that never uses it; resolving that
 * entry throws, and save rejects it. Refs are resolved in memory at load time; the file
 * on disk keeps the refs.
 *
 * Ref resolution: `secrets:` is built in (see `secrets.ts`). `vlt:` / `keepass:` are
 * resolved through {@link registerSecretResolver} — provided by `@mt/plugins`, which
 * registers them as an import side effect (`import '@mt/plugins'`).
 */

/** Resolves one vault secret ref (e.g. `vlt:<name>`) to its value, in memory only. */
export type SecretResolver = (
  value: string,
  env: Record<string, string | undefined>,
) => Promise<string>

const secretResolvers = new Map<string, SecretResolver>()

/**
 * Register a resolver for a secret-ref prefix (e.g. `vlt:`, including the colon).
 * Later registrations replace earlier ones. Called by `@mt/plugins` at import time.
 */
export function registerSecretResolver(prefix: string, resolver: SecretResolver): void {
  if (!/^[a-z][a-z0-9-]*:$/.test(prefix)) {
    throw new Error(`Invalid secret ref prefix "${prefix}": use lowercase "<name>:"`)
  }
  secretResolvers.set(prefix, resolver)
}

/** Remove all registered resolvers (tests). The built-in `secrets:` resolution is unaffected. */
export function resetSecretResolvers(): void {
  secretResolvers.clear()
}

/** Prefixes with a registered resolver (tests/diagnostics). */
export function registeredSecretPrefixes(): string[] {
  return [...secretResolvers.keys()]
}

export const VAULT_PROVIDERS = [
  'ollama',
  'openrouter',
  'openai',
  'anthropic',
  'custom',
  'router',
] as const

export type VaultProvider = (typeof VAULT_PROVIDERS)[number]

export function emptyVault(): Vault {
  return { version: 1, entries: {} }
}

/**
 * Candidate vault file paths in load order (later overrides earlier): the user vault first,
 * then project vaults from the git top-level down to the run root. A nested run root
 * (`samples/<name>`) therefore sees the repository vault while a nearer project vault wins.
 */
export function vaultPaths(projectRoot: string, env: Record<string, string | undefined>): string[] {
  const override = env.MT_VAULT
  if (override) return [resolve(override)]
  const mtHome = env.MT_HOME || join(env.HOME || homedir(), '.mt')
  const root = resolve(projectRoot)
  const project = searchDirs(root).map((dir) => join(dir, '.mt', 'vault.json'))
  return [...new Set([join(mtHome, 'vault.json'), ...project])]
}

/** Git top-level of `root`, or undefined when no ancestor holds a `.git` entry. */
function gitTopLevel(root: string): string | undefined {
  let dir = root
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/** `root` and its ancestors up to the git top-level, farthest first (nearest wins on merge). */
function searchDirs(root: string): string[] {
  const dirs = [root]
  const top = gitTopLevel(root)
  if (top === undefined || top === root) return dirs
  let dir = root
  while (dir !== top) {
    dir = dirname(dir)
    dirs.push(dir)
  }
  return dirs.reverse()
}

/** True when a key value is a secret reference (`vlt:`, `keepass:` or `secrets:`). */
export function isSecretRef(value: string): boolean {
  return SECRET_REF_PREFIXES.some((prefix) => value.startsWith(prefix))
}

/** Fields of an entry holding a plaintext (non-ref) key: `apiKey` and/or `apiKeys[i]`. */
export function findPlaintextKeys(entry: VaultEntry): string[] {
  const found: string[] = []
  if (entry.apiKey !== undefined && !isSecretRef(entry.apiKey)) found.push('apiKey')
  entry.apiKeys?.forEach((key, i) => {
    if (!isSecretRef(key)) found.push(`apiKeys[${i}]`)
  })
  return found
}

function plaintextMessage(name: string, fields: string[]): string {
  return `entry "${name}": plaintext ${fields.join(', ')} is not allowed (value not shown). Store the key in the secrets store and reference it as "secrets:<name>" (or "vlt:<name>" / "keepass:<title>"), e.g. via \`mt vault add ${name} --api-key <key>\`.`
}

/** Plaintext fields per loaded vault, by entry name; lost on copies (a copy is edited, not resolved). */
const plaintextFieldsByVault = new WeakMap<Vault, Map<string, string[]>>()

function recordPlaintextEntry(vault: Vault, name: string, fields: string[]): void {
  let recorded = plaintextFieldsByVault.get(vault)
  if (recorded === undefined) {
    recorded = new Map()
    plaintextFieldsByVault.set(vault, recorded)
  }
  recorded.set(name, fields)
}

function warnUnresolvedEntry(name: string, error: Error): void {
  const line = formatLogLine('warn', `Vault entry ${name} is not resolved: ${error.message}`)
  process.stderr.write(`${line}\n`)
}

/**
 * Throw when a loaded entry held plaintext keys. Resolved values look plaintext too, so the
 * load-time record is authoritative: this names the entry and the fix, never the value.
 */
export function assertVaultEntryResolvable(vault: Vault, name: string): void {
  const fields = plaintextFieldsByVault.get(vault)?.get(name) ?? []
  if (fields.length === 0) return
  const searched = vaultSearchedPaths(vault)
  throw new Error(
    `${plaintextMessage(name, fields)}${searched.length ? ` Searched: ${searched.join(', ')}.` : ''}`,
  )
}

/** Throw for the first plaintext entry of a raw (unresolved) vault, e.g. `mt vault list`. */
export function assertNoPlaintextEntries(vault: Vault): void {
  for (const [name, entry] of Object.entries(vault.entries)) {
    const fields = findPlaintextKeys(entry)
    if (fields.length > 0) throw new Error(plaintextMessage(name, fields))
  }
}

/** Paths `loadVault` searched, kept beside the vault (not serialized, lost on copies). */
const searchedVaultPaths = new WeakMap<Vault, string[]>()

/** Vault files consulted for this vault instance; empty for hand-built vaults. */
function vaultSearchedPaths(vault: Vault): string[] {
  return searchedVaultPaths.get(vault) ?? []
}

export async function loadVault(
  projectRoot: string,
  env: Record<string, string | undefined> = process.env,
  options: LoadVaultOptions = {},
): Promise<Vault> {
  const paths = vaultPaths(projectRoot, env)
  const vault = emptyVault()
  for (const path of paths) {
    const file = await readVaultFile(path)
    if (file) Object.assign(vault.entries, file.entries)
  }
  searchedVaultPaths.set(vault, paths)
  if (options.resolveRefs !== false && options.resolveVlt !== false) {
    await resolveSecretRefs(
      vault,
      {
        ...env,
        MT_PROJECT_ROOT: env.MT_PROJECT_ROOT ?? resolve(projectRoot),
      },
      options.onResolveError,
      options.only,
    )
  }
  return vault
}

/**
 * Resolve secret refs in place. Errors name the entry and secret, never values.
 *
 * Strict by default: the first failing entry throws. With `onResolveError`, a failure is
 * reported to the callback and that entry keeps its raw `apiKey`/`apiKeys` refs, so an
 * unused broken entry cannot block every run.
 *
 * A plaintext entry is never resolved and never blocks the load: it is recorded, reported
 * once through `onResolveError` (or one WARN without a callback), and fails only when a
 * caller resolves it.
 */
async function resolveSecretRefs(
  vault: Vault,
  env: Record<string, string | undefined>,
  onResolveError?: (name: string, error: Error) => void,
  only?: readonly string[],
): Promise<void> {
  const selected = only === undefined ? undefined : new Set(only)
  for (const [name, entry] of Object.entries(vault.entries)) {
    const plaintext = findPlaintextKeys(entry)
    if (plaintext.length > 0) {
      // Record every plaintext entry so any later resolve fails; report only the selected
      // ones, so `only` callers stay quiet about an unrelated stale entry.
      recordPlaintextEntry(vault, name, plaintext)
      if (selected === undefined || selected.has(name)) {
        const error = new Error(plaintextMessage(name, plaintext))
        if (onResolveError !== undefined) onResolveError(name, error)
        else warnUnresolvedEntry(name, error)
      }
      continue
    }
    if (selected !== undefined && !selected.has(name)) continue
    try {
      // Resolve into locals first: a partial failure leaves both fields untouched.
      const apiKey =
        entry.apiKey === undefined ? undefined : await resolveEntrySecret(entry.apiKey, env)
      const apiKeys =
        entry.apiKeys === undefined
          ? undefined
          : await Promise.all(entry.apiKeys.map((key) => resolveEntrySecret(key, env)))
      if (apiKey !== undefined) entry.apiKey = apiKey
      if (apiKeys !== undefined) entry.apiKeys = apiKeys
    } catch (err) {
      // Lenient mode: a store that was never provisioned is the same as "entry not found".
      // Keep the raw ref (it fails loudly when `resolveVaultRef` actually needs it) and stay
      // quiet - an optional ref must not warn on every run start.
      if (onResolveError !== undefined && err instanceof SecretStoreMissingError) continue
      const message = err instanceof Error ? err.message : String(err)
      if (onResolveError === undefined) throw new Error(`Vault entry "${name}": ${message}`)
      onResolveError(name, new Error(message))
    }
  }
}

async function resolveEntrySecret(
  value: string,
  env: Record<string, string | undefined>,
): Promise<string> {
  if (isStoreRef(value)) return resolveSecretValue(value, env)
  const colon = value.indexOf(':')
  if (colon > 0) {
    const resolver = secretResolvers.get(value.slice(0, colon + 1))
    if (resolver !== undefined) return resolver(value, env)
  }
  return value
}

async function readVaultFile(path: string): Promise<Vault | undefined> {
  const parsed = await readJsonOrThrow(path, 'vault', { ignoreMissing: true })
  if (parsed === undefined) return undefined
  return validateVault(parsed, path)
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function validateVault(data: unknown, path: string): Vault {
  if (!isRecord(data)) throw new Error(`Invalid vault ${path}: expected a JSON object`)
  if (data.version !== 1) throw new Error(`Invalid vault ${path}: "version" must be 1`)
  if (!isRecord(data.entries)) throw new Error(`Invalid vault ${path}: "entries" must be an object`)
  const entries: Record<string, VaultEntry> = {}
  for (const [name, value] of Object.entries(data.entries)) {
    entries[name] = validateEntry(name, value, path)
  }
  return { version: 1, entries }
}

function validateEntry(name: string, value: unknown, path: string): VaultEntry {
  const fail = (msg: string): never => {
    throw new Error(`Invalid vault ${path}: entry "${name}": ${msg}`)
  }
  if (name === '' || name.includes('/')) fail('name must be non-empty and contain no "/"')
  if (!isRecord(value)) return fail('expected an object')
  const provider = value.provider
  if (!VAULT_PROVIDERS.some((p) => p === provider)) {
    return fail(`"provider" must be one of ${VAULT_PROVIDERS.join(', ')}`)
  }
  const str = (key: string): string | undefined => {
    const v = value[key]
    if (v === undefined) return undefined
    if (typeof v !== 'string') return fail(`"${key}" must be a string`)
    return v
  }
  const strList = (key: string): string[] | undefined => {
    const v = value[key]
    if (v === undefined) return undefined
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
      return fail(`"${key}" must be an array of strings`)
    }
    return v as string[]
  }
  const entry: VaultEntry = { provider: provider as VaultProvider }
  const baseUrl = str('baseUrl')
  if (baseUrl !== undefined) entry.baseUrl = baseUrl
  const apiKey = str('apiKey')
  if (apiKey !== undefined) entry.apiKey = apiKey
  const apiKeys = strList('apiKeys')
  if (apiKeys !== undefined) entry.apiKeys = apiKeys
  const models = strList('models')
  if (models !== undefined) entry.models = models
  const defaultModel = str('defaultModel')
  if (defaultModel !== undefined) entry.defaultModel = defaultModel
  const notes = str('notes')
  if (notes !== undefined) entry.notes = notes
  const headers = value.headers
  if (headers !== undefined) {
    if (!isRecord(headers) || Object.values(headers).some((h) => typeof h !== 'string')) {
      fail('"headers" must be an object of strings')
    }
    entry.headers = { ...(headers as Record<string, string>) }
  }
  return entry
}

/** Mask a secret: `sk-…abcd` (prefix up to first '-', last 4 chars); short values fully hidden. */
export function maskSecret(secret: string): string {
  if (secret.length < 12) return '…'
  const dash = secret.indexOf('-')
  const prefix = dash > 0 && dash <= 6 ? secret.slice(0, dash + 1) : ''
  return `${prefix}…${secret.slice(-4)}`
}

/** Refs (`secrets:x`) are not secrets and stay readable; anything else is masked. */
function maskKey(value: string): string {
  return isSecretRef(value) ? value : maskSecret(value)
}

/** Copy of the vault with apiKey / apiKeys / header values masked. */
export function maskVault(vault: Vault): Vault {
  const entries: Record<string, VaultEntry> = {}
  for (const [name, e] of Object.entries(vault.entries)) {
    const copy: VaultEntry = { ...e }
    if (e.apiKey !== undefined) copy.apiKey = maskKey(e.apiKey)
    if (e.apiKeys) copy.apiKeys = e.apiKeys.map(maskKey)
    if (e.headers) {
      copy.headers = Object.fromEntries(
        Object.entries(e.headers).map(([k, v]) => [k, maskSecret(v)]),
      )
    }
    if (e.models) copy.models = [...e.models]
    entries[name] = copy
  }
  return { version: 1, entries }
}

/** True for a known provider id. */
export function isVaultProvider(value: string): value is VaultProvider {
  return (VAULT_PROVIDERS as readonly string[]).includes(value)
}

/** Entry names are plain identifiers — non-empty and free of path separators. */
export function isValidEntryName(name: string): boolean {
  return name !== '' && !name.includes('/')
}

/** Add or replace an entry in a copy of the vault. Throws on an invalid name or provider. */
export function addEntry(vault: Vault, name: string, entry: VaultEntry): Vault {
  if (!isValidEntryName(name)) {
    throw new Error(`Invalid vault entry name "${name}": must be non-empty and contain no "/"`)
  }
  if (!isVaultProvider(entry.provider)) {
    throw new Error(
      `Invalid vault entry "${name}": "provider" must be one of ${VAULT_PROVIDERS.join(', ')}`,
    )
  }
  const plain = findPlaintextKeys(entry)
  if (plain.length > 0) throw new Error(`Invalid vault ${plaintextMessage(name, plain)}`)
  return { version: 1, entries: { ...vault.entries, [name]: entry } }
}

/** Remove an entry from a copy of the vault. Throws when the entry is missing. */
export function removeEntry(vault: Vault, name: string): Vault {
  if (!Object.hasOwn(vault.entries, name)) {
    throw new Error(`Unknown vault entry "${name}"`)
  }
  const entries = { ...vault.entries }
  delete entries[name]
  return { version: 1, entries }
}

/** Parse `vault://<entry>[/<model>]` or `@vault/<entry>[/<model>]`; undefined if not a ref. */
export function parseVaultRef(ref: string): VaultRef | undefined {
  let rest: string
  if (ref.startsWith('vault://')) rest = ref.slice('vault://'.length)
  else if (ref.startsWith('@vault/')) rest = ref.slice('@vault/'.length)
  else return undefined
  const slash = rest.indexOf('/')
  const entry = slash === -1 ? rest : rest.slice(0, slash)
  if (entry === '') return undefined
  const model = slash === -1 ? '' : rest.slice(slash + 1)
  return model === '' ? { entry } : { entry, model }
}

export function resolveVaultRef(vault: Vault, ref: string): ResolvedVaultRef {
  const parsed = parseVaultRef(ref)
  if (!parsed) throw new Error(`Not a vault reference: "${ref}"`)
  const found = Object.hasOwn(vault.entries, parsed.entry) ? vault.entries[parsed.entry] : undefined
  if (!found) {
    const names = Object.keys(vault.entries)
    const searched = vaultSearchedPaths(vault)
    throw new Error(
      `Vault ref "${ref}": unknown entry "${parsed.entry}". Available entries: ${
        names.length ? names.join(', ') : '(none)'
      }.${searched.length ? ` Searched: ${searched.join(', ')}.` : ''}`,
    )
  }
  // A plaintext entry is kept at load so it cannot block unrelated runs; using it must fail.
  assertVaultEntryResolvable(vault, parsed.entry)
  // Lenient loading keeps a raw ref when its store was absent. Using such an entry must fail
  // loudly instead of sending the literal `secrets:...` string as an API key.
  const unresolved = [found.apiKey, ...(found.apiKeys ?? [])].filter(
    (value): value is string => value !== undefined && isSecretRef(value),
  )
  if (unresolved.length > 0) {
    throw new Error(
      `Vault ref "${ref}": entry "${parsed.entry}" has unresolved secret ref ${unresolved
        .map((value) => `"${value}"`)
        .join(', ')}. Provision the secret store or remove the ref.`,
    )
  }
  const model = parsed.model ?? found.defaultModel
  if (model !== undefined && found.models && !found.models.includes(model)) {
    throw new Error(
      `Vault ref "${ref}": model "${model}" not in entry "${parsed.entry}". Available models: ${
        found.models.join(', ') || '(none)'
      }`,
    )
  }
  return { entry: found, name: parsed.entry, model }
}

/** Atomic write (temp-then-rename), file mode 0600; rejects plaintext keys, parent dir created if needed. */
export async function saveVault(path: string, vault: Vault): Promise<void> {
  for (const [name, entry] of Object.entries(vault.entries)) {
    const plain = findPlaintextKeys(entry)
    if (plain.length > 0)
      throw new Error(`Refusing to write ${path}: ${plaintextMessage(name, plain)}`)
  }
  await atomicWriteFile(path, `${JSON.stringify(vault, null, 2)}\n`, {
    mode: 0o600,
    createParent: true,
  })
}
