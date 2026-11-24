/**
 * `mt vault` — manage the gitignored vault of LLM endpoint data.
 *
 * Implementation lives in `./vault/`; this module keeps the historical import path and
 * export surface.
 */
export { vaultCommand } from './vault/command.js'
