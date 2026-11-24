import { DEFAULT_RUN_LIMIT, type InfoOptions } from './types.js'

/** Parse and validate `mt info` arguments. */
export function parseInfoArgs(args: string[]): { options: InfoOptions; help: boolean } {
  // Help wins over every other flag, so `--help --bogus` never fails or echoes a value.
  if (args.includes('-h') || args.includes('--help')) {
    return { options: { json: args.includes('--json'), runs: DEFAULT_RUN_LIMIT }, help: true }
  }

  let json = false
  let runs = DEFAULT_RUN_LIMIT
  let help = false

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string
    if (arg === '-h' || arg === '--help') {
      help = true
      continue
    }
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--runs') {
      const value = args[++i]
      runs = parseRunLimit(value)
      continue
    }
    if (arg.startsWith('--runs=')) {
      runs = parseRunLimit(arg.slice('--runs='.length))
      continue
    }
    if (arg.startsWith('-')) {
      // Never echo a value: `--token=secret` may be a mistyped credential.
      const name = arg.includes('=') ? `${arg.slice(0, arg.indexOf('='))}=<redacted>` : arg
      throw new Error(`Unknown option: ${name}`)
    }
    throw new Error('Unexpected positional argument')
  }

  return { options: { json, runs }, help }
}

function parseRunLimit(value: string | undefined): number {
  if (value === undefined || value === '') {
    throw new Error('--runs requires a non-negative integer')
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`--runs requires a non-negative integer, got ${JSON.stringify(value)}`)
  }
  const parsed = Number.parseInt(value, 10)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`--runs requires a non-negative integer, got ${JSON.stringify(value)}`)
  }
  return parsed
}

export function printUsage(): void {
  console.error('Usage: mt info [--json] [--runs <n>]')
}

export function printHelp(): void {
  console.log(`Usage: mt info [--json] [--runs <n>]

Show the effective mt.json (defaults merged, secrets masked) and the .mt state/runs.

Options:
  --json         Emit one machine-readable JSON document (schemaVersion 1)
  --runs <n>     Limit the run table to n runs (default 10; 0 = all)
  -h, --help     Show this help

Only existence of .env/vault/master-key files is checked; their contents are never read.`)
}
