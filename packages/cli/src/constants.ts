/**
 * Static module-level constants for @mt/cli.
 *
 * This is the only home for immutable literals and defaults shared across modules.
 * Values derived from runtime input stay next to their use with a
 * `// constants-allow: <reason>` comment (see docs/steering/structure.md).
 */

// ---------------------------------------------------------------------------
// Migrated module-level constants (T312)
// ---------------------------------------------------------------------------

/** Tool output is a log line, so it is clipped instead of printed in full. */
export const OUTPUT_LIMIT = 500

export const REPL_COMMANDS = ['.exit', '.quit']

export const CREDENTIAL_PATTERN = /(?:key|token|secret|password|passwd|credential|auth)/i

export const SOURCE_LABEL: Record<string, string> = {
  env: 'MT_SECRETS_PASSWORD',
  'env-file': 'MT_SECRETS_PASSWORD_FILE',
  project: 'project master.key',
  user: 'user master.key',
  default: 'built-in default (obfuscation only, public password)',
}

export const FILE_NAME = 'SKILL.md'

/** Tail lines `mt inspect` shows per `logs/<stepId>.log` (`--steps` overrides). */
export const INSPECT_STEP_LINES = 5

/** Tail lines `mt inspect` shows from `run.log` for runs with no engine events/step logs. */
export const INSPECT_LEGACY_LINES = 5

/**
 * Keys whose values are treated as credentials (`apiKey`, `apiKeys`, `tokens`,
 * `authorization`, `openrouterKey`, `client_secret`, ...). `mt info` uses this masker;
 * `mt explain` keeps its own narrower env-only masker.
 */
export const SECRET_KEY_PATTERN =
  /(?:^|_)(api_?keys?|tokens?|secrets?|passwords?|passwd|credentials?|private_key|auth|authorization|bearer|access_key|client_secret|(?:[a-z0-9]+_)*keys?)(?:_|$)/i

/**
 * `secrets` is a config container, not a secret: its `envFile` path must stay readable.
 * Child keys are still inspected (and masked when they look like credentials).
 */
export const SECRET_CONTAINER_KEYS = new Set(['secrets'])

/** Path-valued config keys: never treat the value itself as a credential. */
export const PATH_VALUE_KEYS = new Set(['envfile'])

export const MAX_BATCH_LINES = 500

/** `mt serve --detach` waits at most this long for the child `/api/health` probe. */
export const HEALTH_TIMEOUT_MS = 5_000

export const HEALTH_POLL_INTERVAL_MS = 100

/** On a failed detach start, print this many trailing `server.log` lines. */
export const LOG_TAIL_LINES = 40
