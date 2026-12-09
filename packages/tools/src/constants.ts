/**
 * Defaults of the LanguageTool integration. Every value is overridable through its
 * `MT_LT_*` env variable; the numeric ones also honour the tunable-constant chain
 * (`MT_CONST_<NAME>`, mt.json `settings.constants.<NAME>`, the per-call `constants`
 * variable) because they are resolved with `resolveTunedNum`.
 */

/** Loopback-only default — a manuscript checker must never leave the host. */
export const DEFAULT_LT_URL = 'http://127.0.0.1:8010'
export const DEFAULT_LT_LANGUAGE = 'en-US'
export const DEFAULT_LT_LEVEL = 'picky'
/** Max characters per `/v2/check` request. */
export const DEFAULT_LT_MAX_CHARS = 15_000
/** Characters shared by two consecutive chunks (duplicate matches are deduped). */
export const DEFAULT_LT_CHUNK_OVERLAP = 300
export const DEFAULT_LT_TIMEOUT_MS = 120_000
export const DEFAULT_LT_CONCURRENCY = 1
/** Pinned image tag — never `latest`, the compose file must be reproducible. */
// 6.6 ships a server jar compiled for Java 17 on a Java 11 image and crash-loops;
// 6.5 is the newest tag that starts on the image's runtime.
export const DEFAULT_LT_IMAGE = 'docker.io/erikvl87/languagetool:6.5'
export const DEFAULT_LT_PORT = 8010
export const DEFAULT_LT_JAVA_XMS = '512m'
export const DEFAULT_LT_JAVA_XMX = '1g'
export const DEFAULT_LT_MEM_LIMIT = '1536m'

// ---------------------------------------------------------------------------
// Migrated module-level constants (T312)
// ---------------------------------------------------------------------------

export const URI_WITH_SCHEME = /^[a-zA-Z][a-zA-Z0-9+\-.]*:\/\//

export const SENTENCE_END = /[.!?](?:\s|$)/g

export const CONTEXT_RE =
  /context[_ ]length|maximum context|context window|too many tokens|prompt is too long|reduce the length|token limit/i

export const CANDIDATE_FREE_SUFFIX = ':free'

export const CANDIDATE_ALLOW_PAID_ENV = 'MT_ALLOW_PAID'

export const PLACEHOLDER = /\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}/g

export const DESCRIPTION =
  'Translates text with an LLM using overridable prompt templates (translate.system / translate.user).'

/**
 * Sources of a resolved model that leave the sticky pin in charge: nothing above the preset
 * defaults chose a model, so `candidates` own it.
 */
export const PINNABLE_MODEL_SOURCES = new Set(['preset-defaults', 'default'])

export const XML_RESULT_BLOCK_RE = /<result>([\s\S]*?)<\/result>/g

export const XML_ID_RE = /<id>\s*(\d+)\s*<\/id>/

export const PROPERTIES_LINE_RE = /^(\d+)\s*=(.*)$/

export const DEFAULT_ENTRY_VARIABLE = 'entries'

export const DEFAULT_PACKET_VARIABLE = 'packet'

export const TITLE_SETTINGS_KEY = 'translate.title.maxTokens'

export const TITLE_ENV_KEY = 'MT_TRANSLATE_TITLE_MAX_TOKENS'

export const FNV64_OFFSET = 0xcbf29ce484222325n

export const FNV64_PRIME = 0x100000001b3n

export const FNV64_MASK = 0xffffffffffffffffn

export const DOC_CHAPTER_ID = 'chapter-doc'

export const DOC_BOOK_ID = 'chapter-doc'

export const KNOWN_KEYS = new Set(['number', 'series', 'warnings'])

/** Max entries kept in the per-tool paragraph memo (LRU eviction). */
export const PARAGRAPH_MEMO_MAX_ENTRIES = 512

/** Average characters per token used for the estimate when no token count is given. */
export const CHARS_PER_TOKEN = 4

export const WIDTH_MIN = 80

export const WIDTH_MAX = 120

export const FRONTMATTER = /^---\n[\s\S]*?\n---/

export const TITLE_LINE = /^title:.*$/m

export const HEADING_LINE = /^#[ \t]+.*$/m

export const ATX_HEADING_RE = /^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/

export const FENCE_RE = /^[ \t]*(`{3,}|~{3,})/

export const SUMMARY_FIELDS = ['title', 'summary', 'heading', 'name', 'id'] as const

export const SEARCH_TEXT_FIELDS = ['text', 'body', 'content', 'markdown', 'summary'] as const

export const SEARCH_TITLE_FIELDS = ['title', 'name', 'chapterTitle'] as const

export const SEARCH_ID_FIELDS = ['id', 'chapterId', 'docId', 'slug'] as const

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const SOURCE_LANG = 'English'

export const DEFAULT_TARGET_LANG = 'ru'

export const DEFAULT_BATCH_SIZE = 20

export const DEFAULT_SCHEMA_DIR = 'chapters/schema'

export const HEADING_FILE_RE = /^chapter(\d+)(?:\.schema)?\.md$/i

export const WORD_RE = /\p{L}+(?:['’]\p{L}+)?/gu

export const DEFAULT_STATS_URI = '@schema'

export const DEFAULT_STATS_FILE = 'stats.json'

export const VERSION = 1

/** A glossary `term` is an organisation only when the model described it as one. */
export const ORGANISATION = /organi[sz]ation|authority|company|agency|crew/i

/** The repo formatter (Biome) wraps JSON at 100 columns. */
export const JSON_WIDTH = 100

export const BRACKET = /\[([^[\]\n]{2,60})\]/g

export const MULTI =
  /\b[A-Z][a-z]+(?:[-'][A-Z][a-z]+)*(?:\s+(?:(?:of(?:\s+the)?|de|von|van|la|le)\s+)?[A-Z][a-z]+(?:[-'][A-Z][a-z]+)*){1,3}/g

export const SINGLE = /\b[A-Z][a-z]{2,}\b/g

// --- heuristic backend (always available, no deps) ------------------------------------------

/** Honorific + name: `Dr. Aris Thorne`, `Lady Mara`. */
export const HONORIFIC =
  /\b(?:Mr|Mrs|Ms|Mx|Dr|Prof|Sir|Dame|Lady|Lord|King|Queen|Prince|Princess|Captain|Sergeant|Master)\.?\s+([A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*(?:\s+[A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*){0,2})/gu

/** Capitalised word sequence: `Arin Vale`, `Iron Keep`, `Marta`. */
export const CAPITALIZED =
  /\b[A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*(?:(?:\s+(?:of(?:\s+the)?|de|von|van|der|den|la|le)\s+|\s+)[A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*){0,3}/gu

/** Quoted name: `"Arin"`, `'Marta'`, `“the Iron Keep”`. */
export const QUOTED = /"([^"\n]{2,40})"|'([^'\n]{2,40})'|“([^”\n]{2,40})”/g

export const COMPROMISE_SELECTORS: Array<[selector: string, type: string]> = [
  ['#Person+', 'person'],
  ['#Place+', 'place'],
  ['#Organization+', 'organization'],
]

/** Capitalised word sequence: `Arin Vale`, `Iron Keep`, `Marta`. */
export const PROPER =
  /\b[A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*(?:\s+[A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*){0,3}/gu

/** Locative phrase: `into the Iron Keep`, `at Kiln`. */
export const LOCATIVE =
  /\b(?:in|into|inside|at|from|near|toward|towards|outside|behind|beyond|across|through|around|along|beside|within)\s+(?:the\s+|a\s+|an\s+)?([A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*(?:\s+[A-Z][\p{Ll}]+(?:['’-][\p{Ll}]+)*){0,2})/gu

/** Id prefix length (hex characters of the sha1 digest). */
export const ID_LENGTH = 12

export const SKIP_TYPES = new Set(['link', 'inlineCode', 'code', 'heading', 'table', 'tableCell'])

/** Common borrowed/indeclinable words ending in a vowel. */
export const KNOWN_INDELINABLES = new Set([
  'пальто',
  'кафе',
  'кино',
  'метро',
  'такси',
  'шоссе',
  'бюро',
  'жюри',
  'пенсне',
  'какао',
])

export const VELAR_SIBILANT_RE = /[кгхжчшщц]$/

export const SIBILANT_RE = /[жчшщц]$/

export const DIAGRAM_KEYWORD_RE =
  /^(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|mindmap)\b/

export const EDGE_RE = /-->|-\.->|==>|---/

/**
 * Output contract of the summary tool: a brief bullet list (the chapter summary is context, not
 * a deliverable). The notes tool keeps the exhaustive `summary.output.bullets` contract.
 */
export const SUMMARY_OUTPUT_BLOCK = 'summary.output.brief'

export const SUMMARY_BULLET_LINE = /^-\s+\S/

export const NOTE_LINE = /^-\s+\S/

/** The terminal punctuation (with closing quotes) of a sentence end. */
export const PUNCTUATION = /^[.!?…]+["»')\]]*/

/** Words that end in a dot without ending the sentence. */
export const ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'e.g',
  'i.e',
  'fig',
  'vol',
  'no',
  'др',
  'см',
  'стр',
  'рис',
  'табл',
  'т.д',
  'т.п',
  'т.к',
])

/** Unicode word token: letters/digits, apostrophes kept inside a word. */
export const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu

export const SUMMARY_MAX_BODY_RATIO = 0.25

export const TAG_RE = /<term id="[^"]*">([\s\S]*?)<\/term>/g

/** Zero-width / invisible formatting characters. */
export const INVISIBLE = /[­᠎​-‏‪-‮⁠-⁤﻿]/g

/** Control characters except tab and newline (handled separately). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control chars is the point
export const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g

/** Exotic unicode spaces (NBSP, en/em/thin space, ideographic space ...). */
export const ODD_SPACES = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\t]/g

/** Stray symbols with no place in prose. */
export const USELESS = /[*~^■-◿★☆※♦❖✽✦✧]+/g

/** Common Cloudflare email-obfuscation placeholder. */
export const CLOUDFLARE_EMAIL = /\[\s*email\s+protected\s*\]/i

export const TERM_ID_RE = /<term id="([^"]*)">/g

export const TERMS_BLOCK_RE = /<terms>([\s\S]*?)<\/terms>/gi

export const TERMS_OPENER_RE = /<terms>/gi

export const TRANSLATE_BODY_SETTINGS = 'translate.body'

export const TRANSLATE_BUDGET_SETTINGS = 'translate.budget'

export const GLOSSARY_BLOCK_HEADER =
  'Glossary (translate these terms exactly as given, never alter them):'

export const DEBUG_DIR = '/tmp/mt-translate-debug'

export const VOCAB_VERSION = 1

/** A term is a proper noun when this share of its mid-sentence mentions is capitalised. */
export const PROPER_MIN_RATIO = 0.8

export const RARE_MIN_COUNT = 3

export const RARE_MAX_COUNT = 12

export const PHRASE_MIN_COUNT = 3

export const PHRASE_MIN_DF = 2

/** R4: a phrase made only of this many most frequent unigrams says nothing new. */
export const NOISE_TOP_UNIGRAMS = 100

/** Per-chapter lists must be complete: `df` counts chapters, not a truncated top-K. */
export const CHAPTER_TOP_K = 1_000_000

/** A possessive ending: `doyle's` -> `doyle`. */
export const POSSESSIVE = /['’]s$/u

/** Any apostrophe inside a token: a possessive (`doyle's`) or a contraction (`isn't`). */
export const APOSTROPHE = /['’]/u

/** Case-preserving unicode word token (same shape as the counter's, case kept). */
export const WORD_TOKEN = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const CYRILLIC = /[\u0400-\u04ff]/g

export const CYRILLIC_WORD = /[\u0400-\u04ff]+/gu

export const METADATA_RESIDUE = /<\/?(?:terms|result)\b[^>]*>/i

export const VOWELS = new Set([...'аеёиоуыэюя'])

export const NAME_ENDINGS = [
  'ой',
  'ей',
  'ом',
  'ем',
  'ам',
  'ям',
  'ах',
  'ях',
  '',
  'а',
  'я',
  'у',
  'ю',
  'е',
  'и',
  'ы',
]

export const LEAK_LINE = /^(?:TL;DR|Translator'?s? note|Source:|https?:\/\/)/i

export const LEAK_TAG = /<[a-z]+>/

export const LEAK_CITATION = /\[\d+\]/

/** Paragraphs shorter than this repeat naturally (dialogue beats, scene breaks). */
export const DUPLICATE_MIN_CHARS = 40

/** Duplicate findings stay readable in logs and reports. */
export const DUPLICATE_PREVIEW_CHARS = 60

export const ZERO_WIDTH_RANGES: [number, number][] = [
  [0x200b, 0x200d],
  [0xfeff, 0xfeff],
]

export const LETTER = /\p{L}/gu

/**
 * Scripts that never belong in a Russian translation. A low-bit quantised multilingual model
 * occasionally emits a token in the wrong writing system — 板甲 ("deck") inside «палубный…
 * магазина» on one chapter of a 21-chapter run — and it is invisible to every ratio-based check
 * because the line is otherwise Russian.
 */
export const FOREIGN_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}]/gu

// {{name}} — the same shape the renderer interpolates (llm-prompts.ts PLACEHOLDER).
export const VALID_PLACEHOLDER_RE = /\{\{\s*([a-zA-Z_][\w.-]*)\s*\}\}/g

export const INVALID_PLACEHOLDER_RE = /\{\{[^{}]*\}\}/g

export const TRIPLE_BRACE_RE = /\{\{\{[^{}]*\}\}\}?/g

export const SINGLE_BRACE_VAR_RE = /\{[a-zA-Z][a-zA-Z0-9._-]*\}/g

export const LATIN = /[a-zA-Z]/g

/** Credential shapes scrubbed from probe error text before it is printed or logged. */
export const PROBE_REDACTIONS: readonly RegExp[] = [
  /Bearer\s+\S+/gi,
  /\b(?:sk|or|key)-[A-Za-z0-9._-]{8,}/gi,
  /\b[A-Za-z0-9_-]{32,}\b/g,
]
