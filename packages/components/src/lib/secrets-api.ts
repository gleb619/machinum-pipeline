/**
 * Client shapes for `GET /api/secrets` (T379).
 *
 * Mirrors the server inventory without importing the backend: names, presence and the config
 * paths that reference each key. Values are not part of the contract.
 */

import { apiFetch } from './api'

export const SECRETS_TIMEOUT_MS = 10_000

export const SECRETS_TIMEOUT_MESSAGE = 'The vault inventory did not answer within 10 s'

export type SecretBackendPrefix = 'secrets:' | 'vlt:' | 'keepass:'

export interface SecretRefLocation {
  /** Display path (`mt.json`, `.mt/vault.json`, `~/.mt/vault.json`, …). */
  file: string
  /** Dotted path inside that file. */
  path: string
}

export interface SecretKeyInfo {
  name: string
  /** `true`/`false` from the backend listing; `null` when presence cannot be checked. */
  present: boolean | null
  references: SecretRefLocation[]
}

export interface SecretBackendInfo {
  prefix: SecretBackendPrefix
  label: string
  description: string
  enabled: boolean
  present: boolean
  location: string
  keys: SecretKeyInfo[]
  warning: string | null
}

export interface SecretsInventory {
  schemaVersion: 1
  backends: SecretBackendInfo[]
  /** Vault fields holding a plaintext key: location only, never the value. */
  plaintext: SecretRefLocation[]
  warnings: string[]
}

export async function fetchSecrets(): Promise<SecretsInventory> {
  let res: Response
  try {
    res = await apiFetch('/api/secrets', { signal: AbortSignal.timeout(SECRETS_TIMEOUT_MS) })
  } catch (failure) {
    if (failure instanceof Error && failure.name === 'TimeoutError') {
      throw new Error(SECRETS_TIMEOUT_MESSAGE)
    }
    throw failure
  }
  if (!res.ok) throw new Error(await errorMessage(res))
  return (await res.json()) as SecretsInventory
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body.error === 'string' && body.error.length > 0) return body.error
  } catch {
    // Non-JSON body: keep the status fallback.
  }
  return `HTTP ${res.status}`
}
