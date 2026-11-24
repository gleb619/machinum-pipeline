// Tunables and defaults of the browser-translation worker.

export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 8787
export const DEFAULT_CONCURRENCY = 4
export const DEFAULT_QUEUE_LIMIT = 32
export const DEFAULT_CACHE_ENTRIES = 1000
export const DEFAULT_CACHE_MAX_BYTES = 64 * 1024 * 1024
export const MAX_BODY_BYTES = 10 * 1024 * 1024
export const RETRY_AFTER_SECONDS = 1
export const SERVER_VERSION = '0.1.0'
export const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])
