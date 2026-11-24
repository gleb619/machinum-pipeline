/**
 * Runner — executes a pipeline definition, manages the state machine, checkpointing and
 * logging.
 *
 * Implementation lives in `./runner/`; this module keeps the historical import path and
 * export surface (`Runner`).
 */
export { Runner } from './runner/lifecycle.js'
