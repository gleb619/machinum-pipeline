/**
 * Encrypted secrets store backend for vault secrets.
 *
 * A vault `apiKey` / `apiKeys[]` value of the form `secrets:<name>` is a reference into a
 * small JSON file encrypted with AES-256-GCM, resolved in memory at load time. The vault
 * file on disk keeps the reference; resolved values are never written back.
 *
 * Implementation lives in `./secrets/`; this module keeps the historical import path and
 * export surface.
 */
export {
  DEFAULT_SECRET_PASSWORD,
  DEFAULT_SECRET_WARNING,
  SECRET_REF_PREFIX,
  defaultSecretStorePath,
  secretsCredentialsConfigured,
  secretsDisabled,
  generateMasterKey,
  isStoreRef,
  masterKeyFileTooOpen,
  masterKeyPaths,
  masterKeyStatus,
  resetSecretDefaultWarning,
  resetMasterKeyWarnings,
  resolveMasterKey,
  writeMasterKeyFile,
} from './secrets/paths.js'
export type { MasterKeySource } from './secrets/paths.js'
export {
  SecretStoreMissingError,
  createSecretStore,
  resetSecretStoreCache,
} from './secrets/store.js'
export {
  getSecret,
  listSecretEntries,
  rekeySecretStore,
  resolveSecretValue,
  rotateSecret,
  setSecret,
} from './secrets/entries.js'
export {
  addSecretKey,
  generateSecretKey,
  listSecretKeys,
  parseSuppliedSecretKey,
  removeSecretKey,
  retireSecretKey,
  rotateSecretKeys,
  useSecretKey,
} from './secrets/keyring.js'
