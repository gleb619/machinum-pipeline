import { readFileSync } from 'node:fs'
import {
  DEFAULT_CACHE_ENTRIES,
  DEFAULT_CACHE_MAX_BYTES,
  DEFAULT_CONCURRENCY,
  DEFAULT_HOST,
  DEFAULT_PORT,
  DEFAULT_QUEUE_LIMIT,
} from './constants.js'
import type { BrowserTranslateServerArgs } from './types.js'

// CLI flag parsing for `mt-browser-translate`.

export const USAGE = `Usage: mt-browser-translate [options]

Start a long-lived browser-translation worker backed by headless Chrome.

Options:
  --host <host>           Bind host (default: ${DEFAULT_HOST})
  --port <n>              Listen port (default: ${DEFAULT_PORT}; 0 = ephemeral)
  --token <token>         Bearer token (default: MT_BROWSER_TRANSLATE_TOKEN)
  --token-file <path>     Read the bearer token from a file
  --chrome-path <path>    Chrome/Chromium executable
  --headless              Run Chrome headless (default)
  --headed                Run Chrome with a visible window
  --concurrency <n>       Max in-flight translations (default: ${DEFAULT_CONCURRENCY})
  --queue-limit <n>       Waiting request limit (default: ${DEFAULT_QUEUE_LIMIT})
  --cache-entries <n>     Server LRU size (default: ${DEFAULT_CACHE_ENTRIES}; 0 disables)
  --cache-max-bytes <n>   Server cache byte cap (default: ${DEFAULT_CACHE_MAX_BYTES})
  --help, -h              Show this help
  --version, -v           Show version

Endpoints:
  GET  /health            Health and cache/concurrency stats (no auth)
  POST /translate         { text, sourceLang?, targetLang, cache? } (bearer auth when set)
`

function parseNumberFlag(name: string, value: string, min: number, max?: number): number {
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min || (max !== undefined && parsed > max)) {
    const range = max === undefined ? `>= ${min}` : `between ${min} and ${max}`
    throw new Error(`${name} must be an integer ${range}`)
  }
  return parsed
}

function optionValue(
  args: readonly string[],
  index: number,
  name: string,
  inline: string | undefined,
): { value: string; next: number } {
  if (inline !== undefined) return { value: inline, next: index }
  const value = args[index + 1]
  if (value === undefined) throw new Error(`Missing value for ${name}`)
  return { value, next: index + 1 }
}

function defaults(): BrowserTranslateServerArgs {
  return {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    headless: true,
    concurrency: DEFAULT_CONCURRENCY,
    queueLimit: DEFAULT_QUEUE_LIMIT,
    cacheEntries: DEFAULT_CACHE_ENTRIES,
    cacheMaxBytes: DEFAULT_CACHE_MAX_BYTES,
    help: false,
    version: false,
  }
}

/** Parse worker CLI flags. Help/version win over every other flag. */
export function parseBrowserTranslateServerArgs(
  argv: readonly string[],
): BrowserTranslateServerArgs {
  const wantedHelp = argv.includes('--help') || argv.includes('-h')
  const wantedVersion = argv.includes('--version') || argv.includes('-v')
  if (wantedHelp || wantedVersion) {
    return { ...defaults(), help: wantedHelp, version: wantedVersion }
  }

  const parsed = defaults()
  parsed.token = process.env.MT_BROWSER_TRANSLATE_TOKEN?.trim() || undefined
  let token: string | undefined

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === undefined) continue
    const equals = arg.indexOf('=')
    const name = equals === -1 ? arg : arg.slice(0, equals)
    const inline = equals === -1 ? undefined : arg.slice(equals + 1)

    if (name === '--host') {
      const value = optionValue(argv, i, name, inline)
      parsed.host = value.value
      i = value.next
    } else if (name === '--port') {
      const value = optionValue(argv, i, name, inline)
      parsed.port = parseNumberFlag('--port', value.value, 0, 65_535)
      i = value.next
    } else if (name === '--token') {
      const value = optionValue(argv, i, name, inline)
      token = value.value
      i = value.next
    } else if (name === '--token-file') {
      const value = optionValue(argv, i, name, inline)
      parsed.tokenFile = value.value
      i = value.next
    } else if (name === '--chrome-path') {
      const value = optionValue(argv, i, name, inline)
      parsed.chromePath = value.value
      i = value.next
    } else if (name === '--headless') {
      parsed.headless = true
    } else if (name === '--headed') {
      parsed.headless = false
    } else if (name === '--concurrency') {
      const value = optionValue(argv, i, name, inline)
      parsed.concurrency = parseNumberFlag('--concurrency', value.value, 1)
      i = value.next
    } else if (name === '--queue-limit') {
      const value = optionValue(argv, i, name, inline)
      parsed.queueLimit = parseNumberFlag('--queue-limit', value.value, 0)
      i = value.next
    } else if (name === '--cache-entries') {
      const value = optionValue(argv, i, name, inline)
      parsed.cacheEntries = parseNumberFlag('--cache-entries', value.value, 0)
      i = value.next
    } else if (name === '--cache-max-bytes') {
      const value = optionValue(argv, i, name, inline)
      parsed.cacheMaxBytes = parseNumberFlag('--cache-max-bytes', value.value, 0)
      i = value.next
    } else {
      throw new Error(`Unknown option: ${name}`)
    }
  }

  if (parsed.tokenFile) {
    if (token !== undefined) {
      throw new Error('Use either --token or --token-file, not both')
    }
    const fileToken = readFileSync(parsed.tokenFile, 'utf8').trim()
    if (!fileToken) throw new Error(`Token file is empty: ${parsed.tokenFile}`)
    token = fileToken
  }

  parsed.token = token?.trim() || parsed.token
  return parsed
}
