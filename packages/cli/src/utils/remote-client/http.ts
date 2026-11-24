import {
  MT_VERSION,
  SYNC_PROTOCOL_VERSION,
  type SyncManifestEntry,
  versionsCompatible,
} from '@mt/core'
import { type RemoteClientOptions, type RemoteHealth, RemoteVersionMismatchError } from './types.js'

export function normalizeBaseUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid remote URL: ${url}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Remote URL must use http or https: ${url}`)
  }
  return trimmed
}

export function endpoint(
  base: string,
  path: string,
  params: Record<string, string | undefined>,
): string {
  const url = new URL(path, `${base}/`)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value)
  }
  return url.toString()
}

export function authHeaders(token: string | undefined): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export async function responseError(response: Response): Promise<Error> {
  let body = ''
  try {
    body = (await response.text()).trim()
  } catch {
    body = ''
  }
  const suffix = body === '' ? '' : `: ${body.slice(0, 500)}`
  return new Error(`Remote request failed (${response.status})${suffix}`)
}

export async function jsonRequest<T>(
  url: string,
  token: string | undefined,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { ...authHeaders(token), ...(init.headers ?? {}) },
  })
  if (!response.ok) throw await responseError(response)
  return (await response.json()) as T
}

/** Fetch the remote health document; no token means the remote may answer with the minimal shape. */
export async function fetchRemoteHealth(url: string, token?: string): Promise<RemoteHealth> {
  return jsonRequest<RemoteHealth>(endpoint(normalizeBaseUrl(url), '/api/health', {}), token)
}

export async function assertRemoteCompatible(
  url: string,
  token?: string,
  allowMismatch = false,
): Promise<RemoteHealth> {
  const health = await fetchRemoteHealth(url, token)
  if (health.syncVersion !== undefined && health.syncVersion !== SYNC_PROTOCOL_VERSION) {
    throw new Error(
      `Remote sync protocol ${health.syncVersion} is not supported (expected ${SYNC_PROTOCOL_VERSION})`,
    )
  }
  if (health.version !== undefined && !versionsCompatible(MT_VERSION, health.version)) {
    if (!allowMismatch) throw new RemoteVersionMismatchError(MT_VERSION, health.version)
  }
  return health
}

export async function fetchRemoteManifest(
  options: Pick<RemoteClientOptions, 'url' | 'token' | 'projectId' | 'runId'> & {
    scope: 'sources' | 'outputs'
  },
): Promise<SyncManifestEntry[]> {
  const base = normalizeBaseUrl(options.url)
  return jsonRequest<SyncManifestEntry[]>(
    endpoint(base, '/api/sync/manifest', {
      projectId: options.projectId,
      scope: options.scope,
      runId: options.runId,
    }),
    options.token,
  )
}
