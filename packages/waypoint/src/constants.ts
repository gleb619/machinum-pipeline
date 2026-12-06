/**
 * Static module-level constants for @mt/waypoint.
 *
 * This is the only home for immutable literals and defaults shared across modules.
 * Values derived from runtime input stay next to their use with a
 * `// constants-allow: <reason>` comment (see docs/steering/structure.md).
 */

// ---------------------------------------------------------------------------
// Migrated module-level constants (T312)
// ---------------------------------------------------------------------------

export const SOURCE_VIEWS = ['group', 'members'] as const

export const VAR_BOOK = 'book'

export const CHAPTER_FILE_RE = /^chapter(\d+)\.md$/i

/**
 * Safe single path segment for the legacy `meta.chapter` routing key
 * (`chapter1-counts.md`). Separators and `..` would escape the target root.
 */
export const CHAPTER_KEY_RE = /^[\p{L}\p{N}_-]+$/u

export const AUTHORED_CHAPTER_RE = /^chapter[-_ ]?(\d+)(?:[._-]([a-z]{2,3}))?\.md$/i

/**
 * A YAML frontmatter block is `---` … `---` at the very start of the file. The closing
 * delimiter must be its own line, so body separators after it stay intact — a body that
 * merely starts with a separator line but has no closing block is left untouched.
 */
export const FRONTMATTER_RE = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/

export const LANG_SEGMENT_RE = /^[\p{L}\p{N}_-]+$/u

/** Lifecycle event types — reserved for the Runner, so an emit channel must not shadow one. */
export const LIFECYCLE_TYPES = new Set([
  'started',
  'step-done',
  'paused',
  'resumed',
  'done',
  'failed',
])

export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024

export const DEFAULT_MAX_BUFFER = 1000

/** Lifecycle events mirrored from the run event log to `/events` subscribers. */
export const MIRRORED_LIFECYCLE_TYPES = new Set(['paused', 'resumed', 'done', 'failed'])

/** Seconds a producer should wait before retrying a 503 (buffer full). */
export const RETRY_AFTER_SECONDS = 1

export const DEFAULT_TIMEOUT_MS = 30_000

/** Bound on the register/deregister request a child source sends to its `mt serve` parent. */
export const PARENT_REQUEST_TIMEOUT_MS = 10_000

/** Default number of retries for network errors, 429 and 5xx. */
export const DEFAULT_RETRIES = 3

/** Base backoff in ms — doubled per attempt (`exp` strategy). */
export const DEFAULT_BACKOFF_MS = 100

/** Ceiling for a single wait (computed backoff or `Retry-After`). */
export const DEFAULT_MAX_BACKOFF_MS = 30_000

/** Verbs the target may send. Body-less verbs are rejected at parse time. */
export const ALLOWED_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const

/** Body shapes the target may send. */
export const ALLOWED_CONTENT_TYPES = ['json', 'item', 'text'] as const

/** Query parameters the target consumes itself — never forwarded to the server. */
export const CONTROL_PARAMS = new Set([
  'method',
  'bearer',
  'timeoutMs',
  'retries',
  'batch',
  'contentType',
])

/** Prefix of the static extra-header parameters (`header.X-Foo=bar`). */
export const HEADER_PARAM_PREFIX = 'header.'

/** Shape of an environment variable name — the canonical `bearer=` reference. */
export const ENV_NAME_PATTERN = /^[A-Z_][A-Z0-9_]*$/

/** RFC 7230 token characters — the legal characters in a header name. */
export const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

/** Replacement written over every masked value. */
export const MASKED = '***'

/** Query keys whose value is a credential and must never reach a log line. */
export const SECRET_QUERY_KEY_PATTERN =
  /(?:^|_)(?:api_?keys?|tokens?|secrets?|passwords?|passwd|credentials?|auth|authorization|bearer|access_key|client_secret|signature|sig|keys?)(?:_|$)/i

export const PATH_SEPARATOR_RE = /[\\/]/
