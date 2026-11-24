import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type SyncDiff, type SyncManifestEntry, atomicWriteFile } from '@mt/core'
import type { SyncStateEntry, SyncStateFile } from './types.js'

export function syncStatePath(root: string, projectId: string): string {
  return join(root, '.mt', 'remote', `${projectId}.sync.json`)
}

function isStateEntry(value: unknown): value is SyncStateEntry {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    typeof record.size === 'number' &&
    typeof record.sha256 === 'string' &&
    typeof record.mtime === 'number'
  )
}

function isEntryMap(value: unknown): value is Record<string, SyncStateEntry> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  return Object.values(value).every(isStateEntry)
}

/** Read the last successful hash map; a missing file is an empty state. */
export async function readSyncState(root: string, projectId: string): Promise<SyncStateFile> {
  const path = syncStatePath(root, projectId)
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { version: 1, projectId, url: '', updatedAt: '', files: {} }
    }
    throw err
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`Invalid sync state at ${path}`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Invalid sync state at ${path}`)
  }
  const record = parsed as Record<string, unknown>
  if (record.version !== 1) throw new Error(`Unsupported sync state version at ${path}`)
  if (!isEntryMap(record.files)) throw new Error(`Invalid sync state files at ${path}`)
  return {
    version: 1,
    projectId,
    url: typeof record.url === 'string' ? record.url : '',
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
    files: record.files,
    outputs: isEntryMap(record.outputs) ? record.outputs : undefined,
  }
}

export async function writeSyncState(root: string, state: SyncStateFile): Promise<void> {
  const path = syncStatePath(root, state.projectId)
  await mkdir(join(root, '.mt', 'remote'), { recursive: true })
  await atomicWriteFile(path, `${JSON.stringify(state, null, 2)}\n`)
}

export function toStateEntry(entry: SyncManifestEntry): SyncStateEntry {
  return { size: entry.size, sha256: entry.sha256, mtime: entry.mtime }
}

function remoteMap(entries: readonly SyncManifestEntry[]): Map<string, SyncManifestEntry> {
  return new Map(entries.map((entry) => [entry.path, entry]))
}

export function pushConflicts(
  diff: SyncDiff,
  remote: readonly SyncManifestEntry[],
  state: SyncStateFile,
): string[] {
  const peers = remoteMap(remote)
  const conflicts = new Set<string>()
  for (const entry of diff.changed) {
    const peer = peers.get(entry.path)
    const last = state.files[entry.path]?.sha256
    if (peer && last !== undefined && peer.sha256 !== last && entry.sha256 !== peer.sha256) {
      conflicts.add(entry.path)
    }
  }
  for (const path of diff.removed) {
    const peer = peers.get(path)
    const last = state.files[path]?.sha256
    if (peer && last !== undefined && peer.sha256 !== last) conflicts.add(path)
  }
  return [...conflicts].sort()
}

export function pullConflicts(
  remote: readonly SyncManifestEntry[],
  local: readonly SyncManifestEntry[],
  state: SyncStateFile,
): string[] {
  const localByPath = new Map(local.map((entry) => [entry.path, entry]))
  const lastByPath = state.outputs ?? state.files
  const conflicts = new Set<string>()
  for (const entry of remote) {
    const current = localByPath.get(entry.path)
    const last = lastByPath[entry.path]?.sha256
    if (
      current &&
      last !== undefined &&
      current.sha256 !== last &&
      entry.sha256 !== current.sha256
    ) {
      conflicts.add(entry.path)
    }
  }
  return [...conflicts].sort()
}
