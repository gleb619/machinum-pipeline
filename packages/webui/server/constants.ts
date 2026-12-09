/**
 * Static module-level constants for @mt/webui.
 *
 * This is the only home for immutable literals and defaults shared across modules.
 * Values derived from runtime input stay next to their use with a
 * `// constants-allow: <reason>` comment (see docs/steering/structure.md).
 */

// ---------------------------------------------------------------------------
// Migrated module-level constants (T312)
// ---------------------------------------------------------------------------

export const TYPING_PACKAGES = [
  '@mt/core',
  '@mt/common',
  '@mt/tools',
  '@mt/waypoint',
  '@mt/filters',
]

/**
 * Mirrors `tsconfig.base.json` (plus the `paths` bridge explained above). Two intentional
 * differences: the TS build bundled with Monaco 0.58 stops at `ES2020`, so `ESNext` (a superset,
 * `lib.esnext.full.d.ts`) stands in for the repo's `ES2022`, and it has no
 * `noUncheckedIndexedAccess` flag at all.
 */
export const COMPILER_OPTIONS = {
  target: 'ESNext',
  module: 'ESNext',
  moduleResolution: 'NodeJs',
  strict: true,
  noImplicitAny: true,
  skipLibCheck: true,
  esModuleInterop: true,
  allowJs: false,
  noEmit: true,
  types: [] as string[],
  baseUrl: 'file:///',
  paths: { '@mt/*': ['node_modules/@mt/*/dist/index.d.ts'] },
}

export const MASKED = '***'

/** Command basenames that launch the machinum-pipeline MCP server from a client config. */
export const MT_COMMAND_BASENAMES = new Set(['mt', 'mt-cli'])

export const RECENT_RUNS = 10

export const SECRET_KEY =
  /(?:^|_)(api_?keys?|tokens?|secrets?|passwords?|passwd|credentials?|private_key|auth|authorization|bearer|access_key|client_secret|(?:[a-z0-9]+_)*keys?)(?:_|$)/i

/** Bound on a forwarded ingest request; a stalled child yields 502 instead of an open socket. */
export const INGEST_UPSTREAM_TIMEOUT_MS = 10_000

export const MAX_SOURCE_BYTES = 2 * 1024 * 1024

export const MAX_EVENT_BYTES = 5 * 1024 * 1024

export const LOG_TAIL = 20

/** `GET /api/runs/:id/items` page size when the request names none. */
export const ITEMS_DEFAULT_LIMIT = 50

/** Largest page `GET /api/runs/:id/items` will serve. */
export const ITEMS_MAX_LIMIT = 200

/** Bytes of `events.jsonl` the item list scans; a longer file answers `truncated: true`. */
export const ITEMS_SCAN_BYTES = 8 * 1024 * 1024

/** Total body budget the `logFiles[].content` fields may consume (1 MB). */
export const LOG_CONTENT_LIMIT = 1024 * 1024

export const MODES = ['editor', 'split', 'flow'] as const

export const VIEWS = [
  'explorer',
  'pipelines',
  'runs',
  'router',
  'workers',
  'settings',
  'info',
  'tools',
  'waypoints',
  'filters',
  'annotations',
  'lab',
  'vault',
  'skill',
  'mcp',
] as const

export const MIN_SPLIT = 25

export const MAX_SPLIT = 75

export const VIEW_MODES = ['pretty', 'diff', 'raw'] as const

export const DRAWER_SIZES = ['sm', 'md', 'xl'] as const

export const KEEP_ALIVE_TABS = { min: 1, max: 20 } as const

export const MAX_OPEN_TABS = { min: 0, max: 100 } as const

/** Explorer persistence cap: expanded dirs beyond this are dropped, not rejected. */
export const MAX_EXPLORER_EXPANDED = 200

export const MAX_EXPLORER_PATH_LENGTH = 512

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
}

export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export const CACHE_TTL_MS = 60_000

export const PROBE_TIMEOUT_MS = 2_000

export const EXCLUDED_SEGMENTS = new Set(['.git', 'node_modules', '.pnpm-store'])

export const DISK_VERSION = 2

export const DISK_MAX_FILES = 20

export const DISK_MAX_BYTES = 2 * 1024 * 1024

export const MODULE_CACHE_MAX = 8

export const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i

export const BEARER = /^Bearer\s+(.+)$/i

export const MAX_HEADER_BYTES = 64 * 1024

export const WORKER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/** Bound on `vlt find`; a stalled CLI yields a timeout warning instead of an open request. */
export const VLT_FIND_TIMEOUT_MS = 5_000

/** Longest first stderr line kept in a `vlt find` failure summary. */
export const VLT_STDERR_SUMMARY_LIMIT = 200

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal escapes is the point
export const VLT_ANSI_ESCAPE = /\x1b\[[0-9;]*m/g

export const VLT_SESSION_PATTERN = /session|locked|unauthor|not logged|authentication/i

// ---------------------------------------------------------------------------
// Search index query scoring
// ---------------------------------------------------------------------------

export const SEARCH_MAX_LIMIT = 200

export const SEARCH_MAX_PREFIX_EXPANSIONS = 32

export const SEARCH_MAX_FUZZY_CANDIDATES = 64

export const SEARCH_MAX_FUZZY_MATCHES = 8

export const SEARCH_MAX_TERM_LENGTH = 24

export const SEARCH_SNIPPET_WINDOW = 160

export const SEARCH_SNIPPET_LEAD = 60

/** Same word shape as the indexer; the backend cannot import @mt/tools. */
export const SEARCH_QUERY_WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu

/** Query-side stopwords (the index never stores them). Kept compact on purpose. */
export const SEARCH_QUERY_STOPWORDS = new Set(
  (
    'a an and are as at be been but by can could did do does for from had has have he her his how i if in ' +
    'into is it its just me more most my no not now of on or our out she should so some than that the ' +
    'their them then there these they this to up us very was we were what when where which who why will ' +
    'with would you your ' +
    'а без бы был была были было быть в вас во вот все вы где да для до его ее если есть еще же за из или ' +
    'им их к как когда кто ли между меня мне много может можно мы на над надо нас не нет ни но ну о об он ' +
    'она они от по под при с сам свое себя со так там тебя тем то того тоже только тот тут ты у уже хотя ' +
    'чего чем через что чтобы эти этого этой этом этот я'
  ).split(' '),
)

// ---------------------------------------------------------------------------
// Waypoint reference table
// ---------------------------------------------------------------------------

export const WAYPOINT_REFERENCE_DOC = 'docs/steering/waypoint/reference.md'

export const WAYPOINT_INDEX_DOC = 'docs/steering/waypoint/wp-index.md'

export const WAYPOINT_GIT_DOC = 'docs/steering/waypoint/git.md'

export const WAYPOINT_ALIASES_DOC = 'docs/steering/waypoint/aliases.md'

export const WAYPOINT_PIPE01 = 'samples/sample1-tutorial/pipelines/pipe01-beginning.ts'

export const WAYPOINT_PIPE02 = 'samples/sample1-tutorial/pipelines/pipe02-waypoints.ts'

export const WAYPOINT_PIPE04 = 'samples/sample1-tutorial/pipelines/pipe04-forks.ts'

export const WAYPOINT_PIPE05 = 'samples/sample1-tutorial/pipelines/pipe05-chunks-ladder.ts'

export const WAYPOINT_PIPE13 = 'samples/sample1-tutorial/pipelines/pipe13-slots.ts'

export const WAYPOINT_TRANSLATE = 'samples/sample2-practical/pipelines/04-translation.ts'
