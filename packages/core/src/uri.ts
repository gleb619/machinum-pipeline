/**
 * URI registry — maps URI schemes to Source/Target factories and resolves
 * named URI shortcuts (aliases). Implementation lives in `./uri/`; this
 * module keeps the historical import path and export surface.
 */
export { MAX_URI_ALIAS_DEPTH } from './uri/constants.js'
export {
  type SchemeAliasEntry,
  type SourceFactory,
  type TargetFactory,
  type UriAliasEntry,
  UriRegistry,
  registry,
} from './uri/registry.js'
