import type { DoctorOptions } from './types.js'

/** Parse and validate `mt doctor` arguments. Help wins over every other flag. */
export function parseDoctorArgs(args: string[]): { options: DoctorOptions; help: boolean } {
  if (args.includes('-h') || args.includes('--help')) {
    const options = { json: args.includes('--json'), probe: args.includes('--probe') }
    return { options, help: true }
  }

  let json = false
  let probe = false
  for (const arg of args) {
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--probe') {
      probe = true
      continue
    }
    if (arg.startsWith('-')) {
      const name = arg.includes('=') ? `${arg.slice(0, arg.indexOf('='))}=<redacted>` : arg
      throw new Error(`Unknown option: ${name}`)
    }
    throw new Error(`Unexpected positional argument: ${arg}`)
  }
  return { options: { json, probe }, help: false }
}

export function printUsage(): void {
  console.error('Usage: mt doctor [--json] [--probe]')
}

export function printHelp(): void {
  console.log(`Usage: mt doctor [--json] [--probe]

Preflight the project before a run: parse mt.json and its imports, resolve the LLM
backend, list every pipeline stage with its model and scored candidates, and flag
unresolved vault or secret refs. Values are never printed; refs are shown as references.

Options:
  --probe        Send one short completion per distinct backend/model (10 s timeout)
  --json         Emit one machine-readable JSON document (schemaVersion 1)
  -h, --help     Show this help

Without --probe no network request is made. Exit code 1 when any check fails.`)
}
