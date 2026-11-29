/**
 * Static module-level constants for @mt/router.
 *
 * This is the only home for immutable literals and defaults shared across modules.
 * Values derived from runtime input stay next to their use with a
 * `// constants-allow: <reason>` comment (see docs/steering/structure.md).
 */

// ---------------------------------------------------------------------------
// Migrated module-level constants (T312)
// ---------------------------------------------------------------------------

export const LIMITED_PATHS = new Set(['/api/chat/completions', '/api/translate'])

export const DEFAULT_INTERVAL_MS = 600_000

export const MOCK_RESPONSE = {
  id: 'mock-1',
  choices: [
    {
      message: {
        role: 'assistant' as const,
        content: 'Mock response from Mt Router',
      },
    },
  ],
  usage: {
    prompt_tokens: 0,
    completion_tokens: 0,
  },
}

/** Router routes built into `mt serve`; `/api/health` intentionally belongs to the admin API. */
export const BUILTIN_ROUTER_PATHS = [
  '/api/chat/completions',
  '/api/translate',
  '/api/pool',
  '/api/models',
  '/api/dashboard',
  '/api/logs',
  '/api/router/health',
] as const

export const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i

export const MAX_LEN = 64

export const LOG_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export const CACHE_TTL_MS = 60_000

export const LIVE_TIMEOUT_MS = 2_000

export const MASK = '***'

export const MIN_SECRET_LENGTH = 4

export const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi

export const SK_KEY = /\bsk-[A-Za-z0-9_-]{6,}/g

// Vault secret refs are not secrets themselves, but they name the secret — scrub them too.
export const VLT_REF = /\bvlt:[A-Za-z0-9._-]+/g

export const KEEPASS_REF = /\bkeepass:(?:\/\/)?[^\s,;]+/g

export const SECRET_REF = /\bsecrets:(?:\/\/)?[^\s,;]+/g

export const SECRET_AAD_PREFIX = 'mt-secrets-v3-secret'

export const SECRET_KDF_N = 16384

export const SECRET_KDF_R = 8

export const SECRET_KDF_P = 1

export const SECRET_MAXMEM = 64 * 1024 * 1024

/** Keep in sync with `STORE_VERSION` in `packages/core/src/secrets/crypto.ts`. */
export const STORE_VERSION = 3

export const KINDS: readonly string[] = ['openrouter', 'ollama', 'openai-compat']

export const SECRET_REF_PREFIXES = ['vlt:', 'keepass:', 'secrets:']

export const VLT_INSTALL_HINT =
  'vlt binary not found. Install it with `mt vault vlt-install`, or run: ' +
  'curl -sSL https://raw.githubusercontent.com/ladzaretti/vlt-cli/main/install.sh | bash'
