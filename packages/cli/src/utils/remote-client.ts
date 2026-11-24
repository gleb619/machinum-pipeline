/**
 * Remote sync client: health/version handshake, manifest diffing, frame upload/download and
 * the local sync-state file. Implementation lives in `./remote-client/`; this module keeps the
 * historical import path and export surface.
 */
export { resolveRemoteConfig, resolveRemoteToken } from './remote-client/config.js'
export {
  assertRemoteCompatible,
  fetchRemoteHealth,
  fetchRemoteManifest,
} from './remote-client/http.js'
export { syncProjectPull, syncProjectPush } from './remote-client/sync.js'
export { encodeSyncFrames } from './remote-client/sync-protocol.js'
export {
  readSyncState,
  syncStatePath,
  writeSyncState,
} from './remote-client/sync-state.js'
export {
  type RemoteClientOptions,
  type RemoteConfigOverrides,
  type RemoteHealth,
  type RemoteSyncResult,
  RemoteVersionMismatchError,
  type ResolvedRemoteConfig,
  SyncConflictError,
  type SyncStateEntry,
  type SyncStateFile,
} from './remote-client/types.js'

import { batches, encodeFrames } from './remote-client/sync-protocol.js'
import { pullConflicts, pushConflicts } from './remote-client/sync-state.js'

export const __remoteClientInternals = {
  encodeFrames,
  batches,
  pushConflicts,
  pullConflicts,
}
