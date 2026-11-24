import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DEFAULT_MAX_FILE_BYTES,
  type SyncDiff,
  SyncFileTooLargeError,
  type SyncManifestEntry,
  buildManifest,
  collectSyncScope,
  createSyncHashCache,
  deleteSyncFile,
  diffManifests,
  writeSyncFile,
} from '@mt/core'
import { assertRemoteCompatible, fetchRemoteManifest, normalizeBaseUrl } from './http.js'
import { downloadFile, uploadFrames } from './sync-protocol.js'
import {
  pullConflicts,
  pushConflicts,
  readSyncState,
  toStateEntry,
  writeSyncState,
} from './sync-state.js'
import {
  type RemoteClientOptions,
  type RemoteSyncResult,
  SyncConflictError,
  type SyncStateFile,
  type UploadFrame,
} from './types.js'

async function localManifestForPaths(
  root: string,
  paths: readonly string[],
  allowRunState: boolean,
): Promise<SyncManifestEntry[]> {
  return buildManifest(root, { files: paths, allowRunState })
}

function emptyResult(
  direction: 'push' | 'pull',
  options: RemoteClientOptions,
  diff: SyncDiff,
): RemoteSyncResult {
  return {
    direction,
    projectId: options.projectId,
    url: options.url,
    added: diff.added.map((entry) => entry.path),
    changed: diff.changed.map((entry) => entry.path),
    removed: [...diff.removed],
    transferred: 0,
    deleted: 0,
    bytes: 0,
    dryRun: options.dryRun === true,
  }
}

function nextState(
  options: RemoteClientOptions,
  base: string,
  files: Record<string, SyncStateFile['files'][string]>,
  outputs: SyncStateFile['outputs'],
): SyncStateFile {
  return {
    version: 1,
    projectId: options.projectId,
    url: base,
    updatedAt: new Date().toISOString(),
    files,
    outputs,
  }
}

/** Push the local source scope to the remote mirror. */
export async function syncProjectPush(options: RemoteClientOptions): Promise<RemoteSyncResult> {
  const base = normalizeBaseUrl(options.url)
  await assertRemoteCompatible(base, options.token, options.allowVersionMismatch === true)
  const remote = await fetchRemoteManifest({ ...options, scope: 'sources' })
  const files = await collectSyncScope(options.root, {
    include: options.include,
    exclude: options.exclude,
  })
  const hashCache = createSyncHashCache()
  const local = await buildManifest(options.root, { files, hashCache })
  const diff = diffManifests(local, remote)
  const state = await readSyncState(options.root, options.projectId)
  const conflicts = pushConflicts(diff, remote, state)
  if (conflicts.length > 0 && options.force !== true) throw new SyncConflictError(conflicts)
  const result = emptyResult('push', options, diff)
  if (options.dryRun === true) return result

  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const uploads: UploadFrame[] = []
  for (const entry of [...diff.added, ...diff.changed]) {
    if (entry.size > maxFileBytes) {
      throw new SyncFileTooLargeError(entry.path, entry.size, maxFileBytes)
    }
    const data = await readFile(join(options.root, ...entry.path.split('/')))
    uploads.push({ path: entry.path, op: 'write', data, sha256: entry.sha256 })
  }
  if (options.prune === true) {
    for (const path of diff.removed) uploads.push({ path, op: 'delete' })
  }
  const bytes = await uploadFrames(base, options.token, options.projectId, uploads)

  const nextFiles = { ...state.files }
  for (const entry of local) nextFiles[entry.path] = toStateEntry(entry)
  if (options.prune === true) {
    for (const path of diff.removed) delete nextFiles[path]
  }
  await writeSyncState(options.root, nextState(options, base, nextFiles, state.outputs))
  return {
    ...result,
    transferred: diff.added.length + diff.changed.length,
    deleted: options.prune === true ? diff.removed.length : 0,
    bytes,
  }
}

/** Pull the remote output scope (run dirs + target outputs) into the local project. */
export async function syncProjectPull(options: RemoteClientOptions): Promise<RemoteSyncResult> {
  const base = normalizeBaseUrl(options.url)
  await assertRemoteCompatible(base, options.token, options.allowVersionMismatch === true)
  const remote = await fetchRemoteManifest({ ...options, scope: 'outputs' })
  const local = await localManifestForPaths(
    options.root,
    remote.map((entry) => entry.path),
    true,
  )
  const diff = diffManifests(remote, local)
  const state = await readSyncState(options.root, options.projectId)
  const conflicts = pullConflicts(remote, local, state)
  const remotePaths = new Set(remote.map((entry) => entry.path))
  const runPrefix = options.runId === undefined ? undefined : `.mt/runs/${options.runId}/`
  const stateOutputs = state.outputs ?? {}
  const staleOutputs = Object.keys(stateOutputs).filter(
    (path) => !remotePaths.has(path) && (runPrefix === undefined || path.startsWith(runPrefix)),
  )
  for (const path of staleOutputs) {
    const current = local.find((entry) => entry.path === path)
    const last = stateOutputs[path]?.sha256
    if (current && last !== undefined && current.sha256 !== last) conflicts.push(path)
  }
  const uniqueConflicts = [...new Set(conflicts)].sort()
  if (uniqueConflicts.length > 0 && options.force !== true) {
    throw new SyncConflictError(uniqueConflicts)
  }
  const result = { ...emptyResult('pull', options, diff), removed: staleOutputs.sort() }
  if (options.dryRun === true) return result

  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  let bytes = 0
  for (const entry of [...diff.added, ...diff.changed]) {
    if (entry.size > maxFileBytes) {
      throw new SyncFileTooLargeError(entry.path, entry.size, maxFileBytes)
    }
    const body = await downloadFile(
      base,
      options.token,
      options.projectId,
      entry,
      'outputs',
      options.runId,
    )
    await writeSyncFile(options.root, entry.path, body, {
      maxBytes: maxFileBytes,
      allowRunState: true,
    })
    bytes += body.length
  }

  let deleted = 0
  const nextOutputs = { ...stateOutputs }
  if (options.prune === true) {
    for (const path of staleOutputs) {
      if (await deleteSyncFile(options.root, path, { allowRunState: true })) deleted++
      delete nextOutputs[path]
    }
  }
  for (const entry of remote) nextOutputs[entry.path] = toStateEntry(entry)
  await writeSyncState(options.root, nextState(options, base, state.files, nextOutputs))
  return {
    ...result,
    transferred: diff.added.length + diff.changed.length,
    deleted,
    bytes,
  }
}
