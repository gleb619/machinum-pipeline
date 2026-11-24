import type { RemoteSyncMode } from '@mt/core'

export interface RemoteHealth {
  status: string
  version?: string
  capabilities?: {
    chrome: boolean
    docker: boolean
    playwright: boolean
    ollama: boolean
  }
  syncVersion?: number
}

export class RemoteVersionMismatchError extends Error {
  constructor(
    readonly localVersion: string,
    readonly remoteVersion: string,
  ) {
    super(
      `Remote mt version ${remoteVersion} is incompatible with local ${localVersion} (major.minor must match)`,
    )
    this.name = 'RemoteVersionMismatchError'
  }
}

export class SyncConflictError extends Error {
  constructor(readonly paths: string[]) {
    super(`Sync conflict on ${paths.length} file(s): ${paths.join(', ')}; use --force to overwrite`)
    this.name = 'SyncConflictError'
  }
}

export interface SyncStateEntry {
  size: number
  sha256: string
  mtime: number
}

export interface SyncStateFile {
  version: 1
  projectId: string
  url: string
  updatedAt: string
  files: Record<string, SyncStateEntry>
  outputs?: Record<string, SyncStateEntry>
}

export interface RemoteClientOptions {
  root: string
  url: string
  token?: string
  projectId: string
  include?: string[]
  exclude?: string[]
  maxFileBytes?: number
  dryRun?: boolean
  prune?: boolean
  force?: boolean
  allowVersionMismatch?: boolean
  runId?: string
}

export interface RemoteSyncResult {
  direction: 'push' | 'pull'
  projectId: string
  url: string
  added: string[]
  changed: string[]
  removed: string[]
  transferred: number
  deleted: number
  bytes: number
  dryRun: boolean
}

export interface ResolvedRemoteConfig {
  url: string
  token?: string
  projectId: string
  include?: string[]
  exclude?: string[]
  maxFileBytes: number
  mode: RemoteSyncMode
}

export interface RemoteConfigOverrides {
  url?: string
  tokenRef?: string
  projectId?: string
}

export interface UploadFrame {
  path: string
  op: 'write' | 'delete'
  data?: Buffer
  sha256?: string
}
