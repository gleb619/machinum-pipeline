/**
 * Pure text-splitting primitives: unit splitting, balanced partitioning and
 * separator-fixated chunking. Dependency-free so every package can reuse it.
 *
 * Implementation lives in `./text-split/`; this module keeps the historical
 * import path and export surface.
 */
export * from './text-split/tokens.js'
export * from './text-split/units.js'
export * from './text-split/readable.js'
export * from './text-split/balance.js'
export * from './text-split/chunks.js'
export * from './text-split/strategies.js'
