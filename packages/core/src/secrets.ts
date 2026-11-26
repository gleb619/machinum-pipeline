/**
 * Embedded encrypted store backend for vault secrets.
 *
 * A vault `apiKey` / `apiKeys[]` value of the form `embed:<name>` is a reference into a
 * small JSON file encrypted with AES-256-GCM, resolved in memory at load time. The vault
 * file on disk keeps the reference; resolved values are never written back.
 *
 * Implementation lives in `./secrets/`; this module keeps the historical import path and
 * export surface.
 */
export {
  DEFAULT_EMBED_PASSWORD,
  DEFAULT_EMBED_WARNING,
  EMBED_REF_PREFIX,
  defaultEmbedPath,
  embedCredentialsConfigured,
  embedDisabled,
  generateMasterKey,
  isEmbedRef,
  masterKeyFileTooOpen,
  masterKeyPaths,
  masterKeyStatus,
  resetEmbedDefaultWarning,
  resetMasterKeyWarnings,
  resolveMasterKey,
  writeMasterKeyFile,
} from './secrets/paths.js'
export type { MasterKeySource } from './secrets/paths.js'
export { EmbedStoreMissingError, createEmbedStore, resetEmbedCache } from './secrets/store.js'
export {
  getEmbedSecret,
  listEmbedEntries,
  rekeyEmbedStore,
  resolveEmbedValue,
  rotateEmbedSecret,
  setEmbedSecret,
} from './secrets/entries.js'
export {
  addEmbedKey,
  generateEmbedKey,
  listEmbedKeys,
  parseSuppliedEmbedKey,
  removeEmbedKey,
  retireEmbedKey,
  rotateEmbedKeys,
  useEmbedKey,
} from './secrets/keyring.js'
