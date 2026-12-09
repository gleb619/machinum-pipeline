/**
 * Single source of truth for text-processing constants (splitting, token budgets,
 * word lengths, verification thresholds). Tools import from here — never redefine
 * the same value locally.
 */

// Splitting primitives are shared core constants; re-exported here so tools keep one import surface.
export {
  BALANCE_ALLOWED_DEVIATION,
  CHARS_PER_TOKEN_HEURISTIC,
  DECORATIVE_LINE_RE,
  DEFAULT_CHUNK_SEPARATOR,
  DEFAULT_CHUNK_TARGET,
  DEFAULT_LINE_MAX_TOKENS,
  DEFAULT_OVERLAP_CHARS,
  DEFAULT_SENTENCE_MAX_CHARS,
  SENTENCE_END_RE,
} from './text-split.js'

// ---------------------------------------------------------------------------
// Batch subflow
// ---------------------------------------------------------------------------

/** Default `batch://` package size when neither `?size=` nor `MT_BATCH_SIZE` is set. */
export const DEFAULT_BATCH_SIZE = 5

// ---------------------------------------------------------------------------
// Filtering
// ---------------------------------------------------------------------------

/** Default `filter://chapter-min-length` threshold when neither env nor settings override it. */
export const DEFAULT_MIN_CHAPTER_CHARS = 200

// ---------------------------------------------------------------------------
// Series splitting
// ---------------------------------------------------------------------------

export const SERIES_SPLIT_STRATEGY = 'balanced'
/**
 * Balanced-strategy target: chapters whose meaningful body exceeds this many
 * characters are split into parts of approximately this size
 * (parts = ceil(bodyChars / target)). Chapters at or below the target stay whole.
 */
export const SERIES_SPLIT_TARGET_CHARS = 10_000

// ---------------------------------------------------------------------------
// Tokens / budgets
// ---------------------------------------------------------------------------

export const TOKEN_ENCODING = 'cl100k_base'
export const DEFAULT_MAX_TOKENS = 12_000
export const DEFAULT_OUTPUT_RESERVE = 2_048
/** Summary-specific fallback; deliberately smaller than DEFAULT_OUTPUT_RESERVE. */
export const SUMMARY_OUTPUT_RESERVE = 1_024
export const CHUNK_SAFETY_RESERVE_TOKENS = 64
export const PROMPT_OVERHEAD_SLACK_TOKENS = 8
export const REASONING_RESERVE_HIGH_TOKENS = 8_000
export const REASONING_RESERVE_LOW_TOKENS = 4_000
export const TRANSLATE_SYSTEM_FALLBACK_TOKENS = 200
export const TRANSLATE_PREFIX_FALLBACK_TOKENS = 100

// ---------------------------------------------------------------------------
// Chunking / splitting
// ---------------------------------------------------------------------------

export const DEFAULT_CHUNK_CONCURRENCY = 2
export const GLOSSARY_CORPUS_MAX_CHARS = 12_000
export const GLOSSARY_CHUNK_MODE = 'shrink'

// ---------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------

export const MIN_SENTENCE_WORDS = 4
export const SUMMARY_SENTENCE_COUNT = 4
export const REPEATED_SENTENCE_MIN_COUNT = 2

// ---------------------------------------------------------------------------
// Words / names
// ---------------------------------------------------------------------------

export const WORD_CHAR_CLASS = '\\p{L}\\p{N}_'
export const MAX_TITLE_LINE_LENGTH = 120
export const BRACKET_TERM_MIN_CHARS = 2
export const BRACKET_TERM_MAX_CHARS = 60
export const BRACKET_TERM_MAX_WORDS = 5
export const QUOTED_NAME_MIN_CHARS = 2
export const QUOTED_NAME_MAX_CHARS = 40
export const WORDLIST_CELL_MAX_CHARS = 64
export const GLOSSARY_MAX_REFS_PER_TERM = 12
export const REF_GRAPH_MAX_HOPS = 3

// ---------------------------------------------------------------------------
// Logging
// ---------------------------------------------------------------------------

/** Max chars of a logged text before it is truncated (start + "..." + end + length). */
export const LOG_TEXT_MAX_LENGTH = 200

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export const DEFAULT_NOTE_COUNT = 10
export const MIN_TERM_COVERAGE = 0.15
export const MIN_TERMS_FOR_COVERAGE = 5
export const SUMMARY_MIN_BODY_WORDS = 40

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export const MIN_CYRILLIC_RATIO = 0.3
export const MAX_UNTRANSLATED_SHARE = 0.3
export const UNTRANSLATED_MIN_LETTERS = 20
export const PARITY_ABS_TOLERANCE = 0.005
export const PARITY_REL_TOLERANCE = 0.15
export const MAX_ISSUES_IN_ERROR = 3
export const MAX_ISSUES_IN_FEEDBACK = 5

// ---------------------------------------------------------------------------
// Frequency / glossary mining
// ---------------------------------------------------------------------------

export const STAT_FREQ_TOP_K = 500
export const STAT_FREQ_MAX_NGRAM = 3
export const STAT_FREQ_MIN_WORD_LENGTH = 1
export const STAT_DICT_TOP_K = 100
export const STAT_DICT_MIN_COUNT = 3
export const GLOSSARY_MIN_COUNT = 2
export const GLOSSARY_ALWAYS_CAP_MIN_COUNT = 3
export const GLOSSARY_RELATIONS_ENABLED = false
export const GLOSSARY_ENRICH_ENABLED = false
export const GLOSSARY_COOCCURRENCE = true
export const MAX_ENTITIES = 200
export const VOCABULARY_DEFAULT_LIMIT = 40
export const VOCABULARY_MAX_LIMIT = 300
export const MAX_SCHEMA_LINES = 80
export const FREQUENT_TERMS_LIMIT = 20

// ---------------------------------------------------------------------------
// Quality
// ---------------------------------------------------------------------------

export const QUALITY_SOURCE_URI = '@normalized'
export const QUALITY_CHAPTERS_SUBDIR = 'normalized'
export const QUALITY_CHAPTERS_URI = '@chapters'

// ---------------------------------------------------------------------------
// Migrated module-level constants (T312)
// ---------------------------------------------------------------------------

export const PROVIDER_DEFAULT_MODEL: Record<string, string> = {
  ollama: 'deepseek-v4.1-flash:cloud',
  openrouter: 'openai/gpt-4o-mini',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-haiku-4-5',
  router: 'openai/gpt-4o-mini',
  custom: 'gpt-4o-mini',
}

export const PROVIDER_DEFAULT_BASE_URL: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
}

export const TOOL_SUMMARY: Record<string, string> = {
  mt_init: 'scaffold mt.json, .mt/ and pipelines/ in the project',
  mt_run: 'run a pipeline file and return its run id/state',
  mt_explain: 'describe a pipeline file without running it',
  mt_info: 'show effective project config, vault entries (masked) and recent runs',
  mt_list: 'list declared pipelines and/or recent runs',
}

export const MT_TOOLS = ['mt_init', 'mt_run', 'mt_explain', 'mt_info', 'mt_list'] as const

export const PI_AGENT_PACKAGE: string = '@mariozechner/pi-coding-agent'

export const PI_AI_PACKAGE: string = '@mariozechner/pi-ai'

export const CATEGORY_PATTERN = Object.freeze(/^[a-z][a-z0-9-]*$/)

export const TMP_MARKER = '.tmp.'

export const CHAPTER_HEADING_RE = /^#\s*(?:Chapter|Глава)\s+(\d+)\b/im
export const CHAPTER_RANGE_RE = /^(\d+)\s*-\s*(\d+)$/
export const CHAPTER_NUMBER_RE = /^\d+$/

export const SAFE_PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export const RESERVED_KEYS = new Set(['kind', 'use', 'from', 'describe'])

export const MODULE_EXTENSIONS = new Set(['.ts', '.mts', '.cts', '.js', '.mjs', '.cjs'])

export const BATCH_MODES = new Set(['', 'tumbling', 'slide', 'members'])

/** Query keys accepted by `batch://...` (`batchSize` is the documented alias of `size`). */
export const BATCH_QUERY_KEYS = new Set(['size', 'batchSize', 'slide'])

export const DEFAULT_RETRY = { max: 3, backoffMs: 1000, strategy: 'exp' as const }

export const DEFAULT_ON_ERROR: 'fail-run' | 'skip-item' | 'dead-letter' = 'fail-run'

export const INTERNAL_FRAME =
  /[\\/]core[\\/](?:src|dist)[\\/]dsl(?:[\\/]|\.ts$)|^node:|^internal[\\/]|[\\/]node_modules[\\/]/

/**
 * `at fn (path:line:column)` and `at path:line:column` — the function-name part is optional
 * and may contain spaces, the path is greedy so Windows drive colons and spaces survive.
 */
export const FRAME = /^\s*at\s+(?:(?:async\s+)?[^(]*?\s+\()?(.+):(\d+):(\d+)\)?\s*$/

export const KNOWN_INPUT_KEYS = new Set(['item', 'meta', 'variables'])

export const STEP_CHECKPOINT_TYPES = new Set([
  'source',
  'tool',
  'flatmap',
  'tap',
  'filter',
  'target',
])

/** Events kept per channel — a late subscriber still sees what was published. */
export const HISTORY_LIMIT = 100

export const URI_WITH_SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//

export const FALLBACK_ROUTE = '*'

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS metrics_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id        TEXT NOT NULL,
  pipeline_id   TEXT NOT NULL,
  step_type     TEXT NOT NULL,
  step_name     TEXT NOT NULL,
  tool_name     TEXT NOT NULL,
  exchange_id   TEXT NOT NULL,
  started_at    TEXT NOT NULL,
  duration_ms   REAL NOT NULL,
  outcome       TEXT NOT NULL,
  error_message TEXT,
  candidate_id  TEXT,
  tokens        REAL,
  score         REAL,
  stage_path    TEXT,
  llm_calls     INTEGER,
  llm_cache_hits INTEGER
);
CREATE INDEX IF NOT EXISTS idx_metrics_events_run_id ON metrics_events (run_id);
CREATE INDEX IF NOT EXISTS idx_metrics_events_tool_name ON metrics_events (tool_name);
CREATE INDEX IF NOT EXISTS idx_metrics_events_started_at ON metrics_events (started_at);

CREATE TABLE IF NOT EXISTS metrics_runs (
  run_id      TEXT PRIMARY KEY,
  pipeline_id TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  ended_at    TEXT,
  duration_ms REAL,
  ok_count    INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  stage_usage TEXT
);
`

export const NATIVE_ADDON_PATTERNS = [
  /invalid ELF header/i,
  /was compiled against a different Node\.js version/i,
  /NODE_MODULE_VERSION/,
  /dlopen/i,
  /Failed to load native binding/i,
  /native binding/i,
  /\.node['"]/,
]

export const PACKAGE_RESOLUTION_PATTERNS = [/Cannot find package/i, /Cannot find module/i]

export const CREDENTIAL_PATTERN = /(?:key|token|secret|password|passwd|credential|auth)/i

/** Config keys that name a credential; matches normalized `api_key`-style names. */
export const CREDENTIAL_KEY_PATTERN =
  /(?:^|_)(api_?keys?|tokens?|secrets?|passwords?|passwd|credentials?|private_key|auth|authorization|bearer|access_key|client_secret|(?:[a-z0-9]+_)*keys?)(?:_|$)/i

/** `secrets` is a config container, not a value; its env-file path stays readable. */
export const CREDENTIAL_CONTAINER_KEY = 'secrets'

/** Path-valued config keys: never treat the value itself as a credential. */
export const CREDENTIAL_PATH_KEY = 'envfile'

/** Replacement written over every redacted value. */
export const REDACTED = '***'

// -- Chapters ----------------------------------------------------------------

export const CHAPTER_FILE_RE = /^chapter[-_ ]?(\d+)(?:[._-]([a-z]{2,3}))?\.md$/i

export const SUFFIX_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

export const SECRET_AAD_PREFIX = 'mt-secrets-v3-secret'

export const STORE_VERSION = 3

export const SECRET_KDF_N = 16384

export const SECRET_KDF_R = 8

export const SECRET_KDF_P = 1

export const SECRET_MAXMEM = 64 * 1024 * 1024

export const SUPPLIED_KEY_SALT = 'mt-secrets-v3-supplied-key:'

export const MIN_PASSPHRASE_LENGTH = 12

export const KID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export const BINDING_KEYS = new Set(['from', 'pipelines', 'exclude', 'enabled'])

export const SLOT_HOLE_SCHEME = 'slot://'

export const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']

export const RESOLVE_EXTENSIONS = [...CODE_EXTENSIONS, '.json']

export const TOOL_ALIAS_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]*$/

export const SECRET_REF_PREFIXES = ['vlt:', 'keepass:', 'secrets:'] as const
