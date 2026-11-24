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
