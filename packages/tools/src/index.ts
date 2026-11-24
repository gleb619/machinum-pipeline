// Public @mt/tools surface. Implementation lives in the source directories below; the group
// barrels under `exports/` keep the historical single import path and export list.
export * from '@mt/core'

export * from './exports/annotation.js'
export * from './exports/core.js'
// `@mt/core` also exports atomicWriteFile; the package-local helper is the public one here.
export { atomicWriteFile } from './exports/core.js'
export * from './exports/normalization.js'
export * from './exports/modification.js'
export * from './exports/verification.js'
export * from './exports/quality.js'
export * from './exports/stubs.js'

// Side-effect import — registers the built-in tool aliases declared in builtin-aliases.ts.
import './builtin-aliases.js'
