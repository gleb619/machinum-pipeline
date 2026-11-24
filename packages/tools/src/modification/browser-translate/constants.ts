// Tunables of the browser-backed Google Translate engine.

export const PAGE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single'
export const DEFAULT_TIMEOUT_MS = 60_000
export const DEFAULT_CONCURRENCY = 3
export const DEFAULT_REMOTE_RETRIES = 2
export const REMOTE_RETRY_BASE_MS = 250
export const MAX_CHUNK_CHARS = 4000
