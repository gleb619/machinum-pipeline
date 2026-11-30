import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { relative } from 'node:path'
import { pathExists, readMtConfig, vaultPaths } from '@mt/core'

/**
 * Secret references that the served project declares (T379).
 *
 * Walks the effective `mt.json` and every vault file `vaultPaths()` would load, collecting only
 * backend prefixes and key names. Plaintext values never leave this module.
 */

export type SecretBackendPrefix = 'secrets:' | 'vlt:' | 'keepass:'

export interface SecretRefLocation {
  /** Display path: project-relative when inside the served project, else `~`-shortened/absolute. */
  file: string
  /** Dotted path inside that file, e.g. `serve.tokenRef` or `entries.openrouter.apiKey`. */
  path: string
}

export interface CollectedRef {
  prefix: SecretBackendPrefix
  name: string
  location: SecretRefLocation
}

export async function collectSecretReferences(
  projectRoot: string,
  env: NodeJS.ProcessEnv,
  warnings: string[],
): Promise<CollectedRef[]> {
  const references: CollectedRef[] = []
  try {
    collectConfigRefs(await readMtConfig(projectRoot), references)
  } catch (error) {
    warnings.push(`Cannot read mt.json references: ${messageOf(error)}`)
  }
  references.push(...(await collectVaultRefs(projectRoot, env, warnings)))
  return references
}

function collectConfigRefs(config: unknown, out: CollectedRef[]): void {
  walkConfig(config, '', out)
}

function walkConfig(value: unknown, path: string, out: CollectedRef[]): void {
  if (typeof value === 'string') {
    const parsed = parseRef(value)
    if (parsed !== null) {
      out.push({ ...parsed, location: { file: 'mt.json', path: path || '(root)' } })
    }
    return
  }
  if (Array.isArray(value)) {
    value.forEach((child, index) => walkConfig(child, `${path}[${index}]`, out))
    return
  }
  if (!isRecord(value)) return
  for (const [key, child] of Object.entries(value)) {
    walkConfig(child, path === '' ? key : `${path}.${key}`, out)
  }
}

async function collectVaultRefs(
  projectRoot: string,
  env: NodeJS.ProcessEnv,
  warnings: string[],
): Promise<CollectedRef[]> {
  const refs: CollectedRef[] = []
  for (const path of vaultPaths(projectRoot, env)) {
    if (!(await pathExists(path))) continue
    const file = displayPath(projectRoot, path)
    let parsed: unknown
    try {
      parsed = JSON.parse(await readFile(path, 'utf-8'))
    } catch {
      warnings.push(`Skipping vault ${file}: invalid JSON.`)
      continue
    }
    if (!isRecord(parsed) || !isRecord(parsed.entries)) {
      warnings.push(`Skipping vault ${file}: no entries object.`)
      continue
    }
    for (const [entry, value] of Object.entries(parsed.entries)) {
      if (!isRecord(value)) continue
      collectVaultValue(value.apiKey, `entries.${entry}.apiKey`, file, refs)
      if (Array.isArray(value.apiKeys)) {
        value.apiKeys.forEach((key, index) =>
          collectVaultValue(key, `entries.${entry}.apiKeys[${index}]`, file, refs),
        )
      }
    }
  }
  return refs
}

function collectVaultValue(value: unknown, path: string, file: string, out: CollectedRef[]): void {
  if (typeof value !== 'string') return
  const parsed = parseRef(value)
  if (parsed !== null) out.push({ ...parsed, location: { file, path } })
}

function parseRef(value: string): { prefix: SecretBackendPrefix; name: string } | null {
  const match = /^(secrets|vlt|keepass):(.+)$/s.exec(value.trim())
  if (match === null) return null
  const prefix = `${match[1]}:` as SecretBackendPrefix
  const name = (match[2] ?? '').replace(/^\/\//, '').trim()
  if (name === '') return null
  return { prefix, name }
}

export function displayPath(projectRoot: string, path: string): string {
  const rel = relative(projectRoot, path).replace(/\\/g, '/')
  if (rel !== '' && !rel.startsWith('../') && rel !== '..' && !rel.startsWith('/')) return rel
  const home = homedir()
  if (path === home) return '~'
  if (path.startsWith(`${home}/`)) return `~${path.slice(home.length)}`
  return path
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
