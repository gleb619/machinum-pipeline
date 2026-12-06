import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { SECRET_REF_PREFIXES } from '../constants.js'
import { isKeepassRef, keepassSignature, resolveKeepassValue } from './keepass.js'
import { isStoreRef, resolveSecretValue, secretsSignature } from './secrets.js'
import { VLT_REF_PREFIX, resolveVltValueSync } from './vlt.js'

/**
 * Router-local vault reader. Deliberate duplicate of the read half of `packages/core/src/vault.ts`
 * (format: `{ version: 1, entries: { <name>: VaultEntry } }`, same path lookup and precedence).
 * The router is standalone and must not import `@mt/*`; keep both formats in sync.
 *
 * Errors never contain file content or secret values: only the path and entry names.
 */

export const VAULT_PROVIDERS = [
  'ollama',
  'openrouter',
  'openai',
  'anthropic',
  'custom',
  'router',
] as const

export type VaultProvider = (typeof VAULT_PROVIDERS)[number]

export interface VaultEntry {
  provider: VaultProvider
  baseUrl?: string
  apiKey?: string
  apiKeys?: string[]
  headers?: Record<string, string>
  models?: string[]
  defaultModel?: string
}

type Env = Record<string, string | undefined>

/** Candidate vault paths in load order (later overrides earlier), as in core `vaultPaths`. */
export function vaultPaths(cwd: string = process.cwd(), env: Env = process.env): string[] {
  if (env.MT_VAULT) return [resolve(env.MT_VAULT)]
  const mtHome = env.MT_HOME || join(env.HOME || homedir(), '.mt')
  return [join(mtHome, 'vault.json'), join(resolve(cwd), '.mt', 'vault.json')]
}

/** Cheap change detector: mtime + size per path, `missing` when absent. Never reads content. */
export function vaultSignature(paths: string[]): string {
  return `${paths
    .map((p) => {
      try {
        const s = statSync(p)
        return `${s.mtimeMs}:${s.size}`
      } catch {
        return 'missing'
      }
    })
    .join('|')}|kp:${keepassSignature()}|emb:${secretsSignature()}`
}

/** Key values must be secret refs; plaintext is rejected at map time (same rule as core). */
function isSecretRef(value: string): boolean {
  return SECRET_REF_PREFIXES.some((prefix) => value.startsWith(prefix))
}

/** Plaintext fields found at parse time; the entry stays in the vault but never becomes usable. */
// constants-allow: module-private marker key, not runtime configuration
const PLAINTEXT_FIELDS: unique symbol = Symbol('mt.router.vault.plaintext')

type MarkedEntry = VaultEntry & { [PLAINTEXT_FIELDS]?: string[] }

/** Fields of a vault entry whose key was plaintext; empty for refs and resolved values. */
export function plaintextFieldsOf(entry: VaultEntry): string[] {
  return (entry as MarkedEntry)[PLAINTEXT_FIELDS] ?? []
}

function markPlaintext(entry: VaultEntry, fields: string[]): void {
  Object.defineProperty(entry, PLAINTEXT_FIELDS, { value: fields, enumerable: false })
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function readVaultFile(path: string): Record<string, VaultEntry> | undefined {
  let raw: string
  try {
    raw = readFileSync(path, 'utf-8')
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'ENOENT') return undefined
    throw new Error(`Cannot read vault ${path}: ${code ?? 'unknown error'}`)
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid vault ${path}: malformed JSON`)
  }
  if (!isRecord(data)) throw new Error(`Invalid vault ${path}: expected a JSON object`)
  if (data.version !== 1) throw new Error(`Invalid vault ${path}: "version" must be 1`)
  if (!isRecord(data.entries)) throw new Error(`Invalid vault ${path}: "entries" must be an object`)
  const entries: Record<string, VaultEntry> = {}
  for (const [name, value] of Object.entries(data.entries)) {
    entries[name] = parseEntry(name, value, path)
  }
  return entries
}

function parseEntry(name: string, value: unknown, path: string): VaultEntry {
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
    return typeof v === 'string' ? v : fail(`"${key}" must be a string`)
  }
  const list = (key: string): string[] | undefined => {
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
  const apiKeys = list('apiKeys')
  if (apiKeys !== undefined) entry.apiKeys = apiKeys
  const plain: string[] = []
  if (entry.apiKey !== undefined && !isSecretRef(entry.apiKey)) plain.push('apiKey')
  entry.apiKeys?.forEach((key, i) => {
    if (!isSecretRef(key)) plain.push(`apiKeys[${i}]`)
  })
  if (plain.length > 0) markPlaintext(entry, plain)
  const models = list('models')
  if (models !== undefined) entry.models = models
  const defaultModel = str('defaultModel')
  if (defaultModel !== undefined) entry.defaultModel = defaultModel
  const headers = value.headers
  if (headers !== undefined) {
    if (!isRecord(headers) || Object.values(headers).some((h) => typeof h !== 'string')) {
      fail('"headers" must be an object of strings')
    }
    entry.headers = { ...(headers as Record<string, string>) }
  }
  return entry
}

function readRawEntries(paths: string[]): Record<string, VaultEntry> {
  const merged: Record<string, VaultEntry> = {}
  for (const path of paths) Object.assign(merged, readVaultFile(path))
  return merged
}

function entryRefs(entry: VaultEntry): string[] {
  return [...(entry.apiKey ? [entry.apiKey] : []), ...(entry.apiKeys ?? [])]
}

/** True when any entry holds a `keepass:` ref (checked before the async load). */
export function vaultHasKeepassRefs(paths: string[]): boolean {
  for (const entry of Object.values(readRawEntries(paths))) {
    if (entryRefs(entry).some((value) => isKeepassRef(value))) return true
  }
  return false
}

function resolveVltEntry(entry: VaultEntry): VaultEntry {
  if (entry.apiKey?.startsWith(VLT_REF_PREFIX)) {
    entry.apiKey = resolveVltValueSync(entry.apiKey)
  }
  if (entry.apiKeys !== undefined) {
    entry.apiKeys = entry.apiKeys.map((key) => resolveVltValueSync(key))
  }
  return entry
}

/** `secrets:` refs resolve synchronously (scrypt + AES-GCM in `node:crypto`). */
function resolveSecretEntry(entry: VaultEntry): VaultEntry {
  if (entry.apiKey !== undefined && isStoreRef(entry.apiKey)) {
    entry.apiKey = resolveSecretValue(entry.apiKey)
  }
  if (entry.apiKeys !== undefined) {
    entry.apiKeys = entry.apiKeys.map((key) => (isStoreRef(key) ? resolveSecretValue(key) : key))
  }
  return entry
}

/**
 * Reads and merges all vault files (project overrides user, whole entry). Missing files = empty.
 * `vlt:` and `secrets:` refs are resolved synchronously; `keepass:` refs are left untouched — use
 * {@link readVaultEntriesAsync} when they must be resolved.
 */
export function readVaultEntries(paths: string[]): Record<string, VaultEntry> {
  const merged = readRawEntries(paths)
  for (const [name, entry] of Object.entries(merged)) {
    try {
      resolveVltEntry(entry)
      resolveSecretEntry(entry)
    } catch (err) {
      throw new Error(`Vault entry "${name}": ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return merged
}

/**
 * Same as {@link readVaultEntries}, but also resolves `keepass:` refs. Async because
 * kdbxweb decrypts through WebCrypto; the database is memoized per process. `secrets:`
 * refs resolve synchronously here as well.
 */
export async function readVaultEntriesAsync(paths: string[]): Promise<Record<string, VaultEntry>> {
  const merged = readRawEntries(paths)
  for (const [name, entry] of Object.entries(merged)) {
    try {
      resolveVltEntry(entry)
      resolveSecretEntry(entry)
      if (entry.apiKey !== undefined && isKeepassRef(entry.apiKey)) {
        entry.apiKey = await resolveKeepassValue(entry.apiKey)
      }
      if (entry.apiKeys !== undefined) {
        entry.apiKeys = await Promise.all(
          entry.apiKeys.map((key) => (isKeepassRef(key) ? resolveKeepassValue(key) : key)),
        )
      }
    } catch (err) {
      throw new Error(`Vault entry "${name}": ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return merged
}
